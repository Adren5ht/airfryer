/* Mes recettes Airfryer — logique de l'appli.
   Toutes les données personnelles sont gardées dans le navigateur (localStorage). */
(function () {
  'use strict';

  var CATS = {
    apero: 'Apéritif & entrées',
    legumes: 'Légumes & accompagnements',
    volaille: 'Volailles',
    viande: 'Viandes',
    poisson: 'Poissons & fruits de mer',
    vege: 'Végétarien',
    petitdej: 'Petit-déjeuner',
    dessert: 'Desserts',
    sauce: 'Sauces & dips'
  };
  var RAYONS_NON_VEGE = { 'Viandes & volailles': 1, 'Charcuterie': 1, 'Poissons & fruits de mer': 1 };

  /* ---------- Mémoire (localStorage) ---------- */
  function lire(cle, defaut) {
    try {
      var v = localStorage.getItem('af_' + cle);
      return v === null ? defaut : JSON.parse(v);
    } catch (e) { return defaut; }
  }
  function ecrire(cle, valeur) {
    try { localStorage.setItem('af_' + cle, JSON.stringify(valeur)); } catch (e) {}
  }

  var etat = {
    stock: lire('stock', {}),                 // ingrédients cochés {id:true}
    toujours: lire('toujours', null),         // ingrédients « toujours en stock » {id:true}
    favoris: lire('favoris', {}),             // {idRecette:true}
    reglages: lire('reglages', {}),           // temps/température modifiés {id:{temp,temps}}
    notes: lire('notes', {}),                 // {idRecette:{etoiles, com}}
    filtres: lire('filtres', { manque: 1, duree: 999, vege: false, cat: '', tri: 'pertinence' })
  };
  if (!etat.toujours) {
    etat.toujours = { sel: true, poivre: true, huile: true, eau: true };
    ecrire('toujours', etat.toujours);
  }

  /* ---------- Préparation des données ---------- */
  var ING = {};          // id -> {id, nom, rayon}
  var ORDRE_RAYONS = [];
  INGREDIENTS.forEach(function (l) {
    ING[l[0]] = { id: l[0], nom: l[1], rayon: l[2] };
    if (ORDRE_RAYONS.indexOf(l[2]) < 0) ORDRE_RAYONS.push(l[2]);
  });

  // Une ligne d'ingrédient : [codes, texte]
  //   codes = "poulet_blanc"           ingrédient nécessaire
  //           "ail persil"             plusieurs ingrédients nécessaires
  //           "cumin|thym"             l'un OU l'autre suffit
  //           "?romarin"               facultatif
  //           "huile ?thym"            huile nécessaire, thym facultatif
  //           ""                       non pris en compte
  function analyserLigne(l) {
    var codes = (l[0] || '').trim();
    var groupes = [];
    var nbFacultatifs = 0;
    if (codes) codes.split(/\s+/).forEach(function (g) {
      if (g.charAt(0) === '?') { nbFacultatifs++; return; } // facultatif : ne compte pas
      groupes.push(g.split('|'));
    });
    var facultatif = nbFacultatifs > 0 && groupes.length === 0;
    return { texte: l[1], facultatif: facultatif, groupes: groupes };
  }

  RECETTES.forEach(function (r) {
    r.lignes = r.ing.map(analyserLigne);
    var vege = true;
    r.lignes.forEach(function (li) {
      li.groupes.forEach(function (g) {
        g.forEach(function (id) {
          if (!ING[id]) { console.warn('Ingrédient inconnu', id, 'dans', r.id); return; }
          // un groupe « A|B » n'est non végétarien que si toutes les options le sont
        });
        var toutesNonVege = g.every(function (id) { return ING[id] && RAYONS_NON_VEGE[ING[id].rayon]; });
        if (toutesNonVege && !li.facultatif) vege = false;
      });
    });
    r.vegetarien = vege;
    r.texteRecherche = normaliser(r.nom + ' ' + r.ing.map(function (l) { return l[1]; }).join(' '));
  });

  function normaliser(s) {
    return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  function echapper(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------- Correspondance avec le garde-manger ---------- */
  function jAi(id) { return !!(etat.stock[id] || etat.toujours[id]); }

  function analyser(r) {
    var manquants = [];
    r.lignes.forEach(function (li) {
      li.manque = false;
      if (li.facultatif) return;
      li.groupes.forEach(function (g) {
        if (!g.some(jAi)) {
          li.manque = true;
          var nom = ING[g[0]] ? ING[g[0]].nom : g[0];
          if (g.length > 1) nom = g.map(function (id) { return ING[id] ? ING[id].nom : id; }).join(' ou ');
          if (manquants.indexOf(nom) < 0) manquants.push(nom);
        }
      });
    });
    return manquants;
  }

  /* ---------- Réglages (temps modifiés) ---------- */
  function cuissonDe(id, tempOrig, tempsOrig) {
    var reg = etat.reglages[id] || {};
    return {
      temp: reg.temp || tempOrig,
      temps: reg.temps || tempsOrig,
      modifTemp: !!reg.temp && reg.temp !== tempOrig,
      modifTemps: !!reg.temps && reg.temps !== tempsOrig
    };
  }
  function minutes(txt) {
    // « 15-20 min » -> 20 ; « 1 h 10 » -> 70 ; sinon le plus grand nombre trouvé
    var t = String(txt).toLowerCase();
    var h = t.match(/(\d+)\s*h\s*(\d+)?/);
    if (h) return parseInt(h[1], 10) * 60 + (h[2] ? parseInt(h[2], 10) : 0);
    var n = t.match(/\d+/g);
    if (!n) return 0;
    return Math.max.apply(null, n.map(Number));
  }
  function dureeDe(r) {
    var reg = etat.reglages[r.id];
    return reg && reg.temps ? minutes(reg.temps) : r.duree;
  }

  /* ---------- Navigation ---------- */
  var TITRES = { stock: 'Mon garde-manger', recettes: 'Recettes possibles', favoris: 'Mes favoris', base: 'Cuissons de base', fiche: 'Recette' };
  var ecranCourant = 'stock';
  var ecranAvantFiche = 'recettes';
  var positionAvantFiche = 0;

  function afficherEcran(nom) {
    var sections = document.querySelectorAll('.ecran');
    for (var i = 0; i < sections.length; i++) sections[i].classList.remove('actif');
    document.getElementById('ecran-' + nom).classList.add('actif');
    var btns = document.querySelectorAll('.onglets button');
    for (var j = 0; j < btns.length; j++) btns[j].classList.toggle('on', btns[j].getAttribute('data-ecran') === nom);
    document.getElementById('titre').textContent = TITRES[nom];
    ecranCourant = nom;
    if (nom === 'recettes') rendreRecettes();
    if (nom === 'favoris') rendreFavoris();
    if (nom === 'base') rendreBase();
    if (nom === 'stock') rendreStock();
  }

  document.querySelector('.onglets').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    afficherEcran(b.getAttribute('data-ecran'));
    window.scrollTo(0, 0);
  });

  /* ---------- Écran Garde-manger ---------- */
  var rechercheIng = document.getElementById('recherche-ing');
  rechercheIng.addEventListener('input', rendreStock);

  function rendreStock() {
    var q = normaliser(rechercheIng.value.trim());
    var html = '';
    ORDRE_RAYONS.forEach(function (rayon) {
      var items = INGREDIENTS.filter(function (l) {
        return l[2] === rayon && (!q || normaliser(l[1]).indexOf(q) >= 0);
      });
      if (!items.length) return;
      html += '<div class="rayon"><h2>' + echapper(rayon) + '</h2><div class="ings">';
      items.forEach(function (l) {
        var id = l[0];
        var toujours = !!etat.toujours[id];
        var coche = toujours || !!etat.stock[id];
        html += '<div class="ing' + (toujours ? ' toujours' : coche ? ' coche' : '') + '">' +
          '<label><input type="checkbox" data-id="' + id + '"' + (coche ? ' checked' : '') + (toujours ? ' disabled' : '') + '>' +
          echapper(l[1]) + '</label>' +
          '<button class="pin' + (toujours ? ' on' : '') + '" data-pin="' + id + '" title="Toujours en stock" aria-label="Toujours en stock">📌</button>' +
          '</div>';
      });
      html += '</div></div>';
    });
    document.getElementById('liste-ing').innerHTML = html || '<p class="vide">Aucun ingrédient ne correspond.</p>';
    var nb = Object.keys(etat.stock).filter(function (k) { return etat.stock[k]; }).length;
    var nbT = Object.keys(etat.toujours).filter(function (k) { return etat.toujours[k]; }).length;
    document.getElementById('resume-stock').textContent =
      nb + ' ingrédient(s) coché(s) · ' + nbT + ' toujours en stock 📌';
  }

  document.getElementById('liste-ing').addEventListener('click', function (e) {
    var pin = e.target.closest('[data-pin]');
    if (pin) {
      var id = pin.getAttribute('data-pin');
      if (etat.toujours[id]) delete etat.toujours[id]; else etat.toujours[id] = true;
      ecrire('toujours', etat.toujours);
      rendreStock();
    }
  });
  document.getElementById('liste-ing').addEventListener('change', function (e) {
    var cb = e.target;
    if (!cb.matches('input[type=checkbox]')) return;
    var id = cb.getAttribute('data-id');
    if (cb.checked) etat.stock[id] = true; else delete etat.stock[id];
    ecrire('stock', etat.stock);
    cb.closest('.ing').classList.toggle('coche', cb.checked);
    var nb = Object.keys(etat.stock).length;
    var nbT = Object.keys(etat.toujours).length;
    document.getElementById('resume-stock').textContent = nb + ' ingrédient(s) coché(s) · ' + nbT + ' toujours en stock 📌';
  });
  document.getElementById('btn-decocher').addEventListener('click', function () {
    if (!confirm('Décocher tous les ingrédients ? (Les ingrédients 📌 « toujours en stock » restent.)')) return;
    etat.stock = {};
    ecrire('stock', etat.stock);
    rendreStock();
  });

  /* ---------- Écran Recettes ---------- */
  var selCat = document.getElementById('filtre-cat');
  selCat.innerHTML = '<option value="">Toutes catégories</option>' + Object.keys(CATS).filter(function (c) {
    return RECETTES.some(function (r) { return r.cat === c; });
  }).map(function (c) { return '<option value="' + c + '">' + CATS[c] + '</option>'; }).join('');

  function majBoutonsFiltres() {
    ['manque', 'duree'].forEach(function (f) {
      var btns = document.querySelectorAll('#filtre-' + f + ' button');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', Number(btns[i].getAttribute('data-v')) === etat.filtres[f]);
    });
    document.getElementById('filtre-vege').classList.toggle('on', etat.filtres.vege);
    selCat.value = etat.filtres.cat;
    document.getElementById('tri').value = etat.filtres.tri;
  }
  ['manque', 'duree'].forEach(function (f) {
    document.getElementById('filtre-' + f).addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      etat.filtres[f] = Number(b.getAttribute('data-v'));
      ecrire('filtres', etat.filtres);
      rendreRecettes();
    });
  });
  document.getElementById('filtre-vege').addEventListener('click', function () {
    etat.filtres.vege = !etat.filtres.vege;
    ecrire('filtres', etat.filtres);
    rendreRecettes();
  });
  selCat.addEventListener('change', function () { etat.filtres.cat = selCat.value; ecrire('filtres', etat.filtres); rendreRecettes(); });
  document.getElementById('tri').addEventListener('change', function (e) { etat.filtres.tri = e.target.value; ecrire('filtres', etat.filtres); rendreRecettes(); });
  document.getElementById('recherche-rec').addEventListener('input', rendreRecettes);

  function etoilesTexte(n) {
    if (!n) return '';
    return '<span class="etoiles-mini">' + '★★★★★'.slice(0, n) + '</span>';
  }

  function carte(r, manquants) {
    var c = cuissonDe(r.id, r.temp, r.temps);
    var note = etat.notes[r.id];
    var badge = manquants.length === 0
      ? '<span class="badge ok">✅ Vous avez tout</span>'
      : '<span class="badge manque">Il manque : ' + echapper(manquants.slice(0, 3).join(', ')) + (manquants.length > 3 ? '…' : '') + '</span>';
    return '<button class="carte" data-recette="' + r.id + '">' +
      '<h3>' + (etat.favoris[r.id] ? '♥ ' : '') + echapper(r.nom) + '</h3>' +
      '<div class="meta"><span>🌡️ ' + echapper(c.temp) + '</span><span>⏱️ ' + echapper(c.temps) + '</span>' +
      '<span>' + CATS[r.cat] + '</span>' + (r.vegetarien ? '<span>🌱</span>' : '') +
      (note && note.etoiles ? etoilesTexte(note.etoiles) : '') + '</div>' +
      badge + '</button>';
  }

  function rendreRecettes() {
    majBoutonsFiltres();
    var q = normaliser(document.getElementById('recherche-rec').value.trim());
    var f = etat.filtres;
    var liste = [];
    RECETTES.forEach(function (r) {
      var m = analyser(r);
      if (m.length > f.manque) return;
      if (dureeDe(r) > f.duree) return;
      if (f.vege && !r.vegetarien) return;
      if (f.cat && r.cat !== f.cat) return;
      if (q && r.texteRecherche.indexOf(q) < 0) return;
      liste.push({ r: r, m: m });
    });
    var note = function (x) { return (etat.notes[x.r.id] && etat.notes[x.r.id].etoiles) || 0; };
    liste.sort(function (a, b) {
      if (f.tri === 'note') return note(b) - note(a) || a.m.length - b.m.length || a.r.nom.localeCompare(b.r.nom);
      if (f.tri === 'duree') return dureeDe(a.r) - dureeDe(b.r) || a.r.nom.localeCompare(b.r.nom);
      if (f.tri === 'nom') return a.r.nom.localeCompare(b.r.nom);
      return a.m.length - b.m.length || note(b) - note(a) || a.r.nom.localeCompare(b.r.nom);
    });
    var nbStock = Object.keys(etat.stock).length;
    document.getElementById('compte-rec').textContent = liste.length + ' recette(s) sur ' + RECETTES.length +
      (nbStock === 0 ? ' — astuce : cochez vos ingrédients dans le garde-manger.' : '');
    document.getElementById('liste-rec').innerHTML = liste.length
      ? liste.map(function (x) { return carte(x.r, x.m); }).join('')
      : '<p class="vide">Aucune recette avec ces filtres.<br>Essayez « Toutes » ou cochez d\'autres ingrédients.</p>';
  }

  function ouvrirDepuisListe(e) {
    var c = e.target.closest('[data-recette]');
    if (!c) return;
    ouvrirFiche(c.getAttribute('data-recette'));
  }
  document.getElementById('liste-rec').addEventListener('click', ouvrirDepuisListe);
  document.getElementById('liste-fav').addEventListener('click', ouvrirDepuisListe);

  /* ---------- Écran Favoris ---------- */
  function rendreFavoris() {
    var favs = RECETTES.filter(function (r) { return etat.favoris[r.id]; });
    favs.sort(function (a, b) { return a.nom.localeCompare(b.nom); });
    document.getElementById('liste-fav').innerHTML = favs.length
      ? favs.map(function (r) { return carte(r, analyser(r)); }).join('')
      : '<p class="vide">Pas encore de favoris.<br>Ouvrez une recette et touchez le cœur ♥.</p>';
  }

  /* ---------- Fiche recette ---------- */
  var recetteOuverte = null;

  function ouvrirFiche(id) {
    var r = RECETTES.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    recetteOuverte = r;
    ecranAvantFiche = ecranCourant;
    positionAvantFiche = window.scrollY;
    rendreFiche();
    afficherEcran('fiche');
    window.scrollTo(0, 0);
  }
  document.getElementById('btn-retour').addEventListener('click', function () {
    afficherEcran(ecranAvantFiche);
    window.scrollTo(0, positionAvantFiche);
  });

  function rendreFiche() {
    var r = recetteOuverte;
    var manquants = analyser(r);
    var c = cuissonDe(r.id, r.temp, r.temps);
    var note = etat.notes[r.id] || { etoiles: 0, com: '' };
    var h = '';
    h += '<div class="fiche-entete"><div><h2>' + echapper(r.nom) + '</h2></div>' +
      '<button class="coeur' + (etat.favoris[r.id] ? ' on' : '') + '" id="btn-fav" aria-label="Favori">♥</button></div>';
    h += '<p class="source">' + CATS[r.cat] + (r.vegetarien ? ' · 🌱 végétarien' : '') + ' · ' + (r.pers ? r.pers + ' pers. · ' : '') +
      (r.suggeree ? '💡 Recette suggérée (non issue de vos livrets)' : 'Source : ' + echapper(r.src) + (r.page ? ', ' + echapper(r.page) : '')) + '</p>';

    h += '<div class="cuisson">' +
      '<div class="bloc"><div class="valeur">' + echapper(c.temp) + '</div><div class="label">Température</div>' +
      (c.modifTemp ? '<div class="origine">origine : ' + echapper(r.temp) + '</div>' : '') + '</div>' +
      '<div class="bloc"><div class="valeur">' + echapper(c.temps) + '</div><div class="label">Temps</div>' +
      (c.modifTemps ? '<div class="origine">origine : ' + echapper(r.temps) + '</div>' : '') + '</div>' +
      '<button class="btn-edit" id="btn-edit">✏️ Ajuster</button></div>';
    h += '<div class="edit-cuisson" id="edit-cuisson">' +
      '<label>Température<input id="in-temp" value="' + echapper(c.temp) + '"></label>' +
      '<label>Temps<input id="in-temps" value="' + echapper(c.temps) + '"></label>' +
      '<button class="btn-principal" id="btn-save-cuisson">Enregistrer</button>' +
      '<button class="btn-secondaire" id="btn-reset-cuisson">Revenir à l\'origine</button></div>';
    if (r.secouer) h += '<p class="info secouer">🔄 ' + echapper(r.secouer === true ? 'Secouer ou retourner à mi-cuisson.' : r.secouer) + '</p>';
    if (r.note205) h += '<p class="info">ℹ️ Le livret indiquait ' + echapper(r.note205) + ' : ramené à 200 °C, le maximum de votre Philips.</p>';
    if (r.remarque) h += '<p class="info remarque">⚠️ ' + echapper(r.remarque) + '</p>';

    h += '<div class="fiche-cols"><div><h3>Ingrédients</h3>';
    h += manquants.length
      ? '<p class="info">En orange : ce qui vous manque.</p>'
      : '<p class="info">✅ Vous avez tout.</p>';
    h += '<ul>' + r.lignes.map(function (li) {
      return '<li class="' + (li.manque ? 'manque' : li.facultatif ? 'facultatif' : '') + '">' + echapper(li.texte) +
        (li.facultatif ? ' <em>(facultatif)</em>' : '') + '</li>';
    }).join('') + '</ul></div>';
    h += '<div><h3>Préparation</h3><ol>' + r.etapes.map(function (e) { return '<li>' + echapper(e) + '</li>'; }).join('') + '</ol>';
    if (r.astuce) h += '<div class="astuce">💡 ' + echapper(r.astuce) + '</div>';
    h += '</div></div>';

    h += '<div class="notes"><h3>Ma note</h3><div class="etoiles" id="etoiles">';
    for (var i = 1; i <= 5; i++) h += '<button data-n="' + i + '" class="' + (i <= note.etoiles ? 'on' : '') + '" aria-label="' + i + ' étoile(s)">★</button>';
    h += '</div><textarea id="commentaire" placeholder="Mon commentaire : un peu sec, ajouter de l\'huile, parfait avec du riz…">' + echapper(note.com || '') + '</textarea></div>';

    h += '<p class="avertissement">Les temps varient selon le modèle d\'airfryer et la taille des morceaux : ajustez avec ✏️. Vérifiez toujours la cuisson à cœur des viandes, volailles et poissons.</p>';
    document.getElementById('fiche').innerHTML = h;

    document.getElementById('btn-fav').onclick = function () {
      if (etat.favoris[r.id]) delete etat.favoris[r.id]; else etat.favoris[r.id] = true;
      ecrire('favoris', etat.favoris);
      this.classList.toggle('on', !!etat.favoris[r.id]);
    };
    document.getElementById('btn-edit').onclick = function () {
      document.getElementById('edit-cuisson').classList.toggle('ouvert');
    };
    document.getElementById('btn-save-cuisson').onclick = function () {
      var t = document.getElementById('in-temp').value.trim();
      var d = document.getElementById('in-temps').value.trim();
      var reg = {};
      if (t && t !== r.temp) reg.temp = t;
      if (d && d !== r.temps) reg.temps = d;
      if (reg.temp || reg.temps) etat.reglages[r.id] = reg; else delete etat.reglages[r.id];
      ecrire('reglages', etat.reglages);
      rendreFiche();
    };
    document.getElementById('btn-reset-cuisson').onclick = function () {
      delete etat.reglages[r.id];
      ecrire('reglages', etat.reglages);
      rendreFiche();
    };
    document.getElementById('etoiles').onclick = function (e) {
      var b = e.target.closest('[data-n]');
      if (!b) return;
      var n = Number(b.getAttribute('data-n'));
      var n2 = (etat.notes[r.id] && etat.notes[r.id].etoiles === n) ? 0 : n; // retoucher la même étoile = enlever la note
      sauverNote(r.id, { etoiles: n2 });
      var bs = this.querySelectorAll('button');
      for (var k = 0; k < bs.length; k++) bs[k].classList.toggle('on', k < n2);
    };
    document.getElementById('commentaire').oninput = function () {
      sauverNote(r.id, { com: this.value });
    };
  }

  function sauverNote(id, changement) {
    var n = etat.notes[id] || { etoiles: 0, com: '' };
    if ('etoiles' in changement) n.etoiles = changement.etoiles;
    if ('com' in changement) n.com = changement.com;
    if (!n.etoiles && !n.com) delete etat.notes[id]; else etat.notes[id] = n;
    ecrire('notes', etat.notes);
  }

  /* ---------- Cuissons de base ---------- */
  var rechercheBase = document.getElementById('recherche-base');
  rechercheBase.addEventListener('input', rendreBase);
  var baseOuverte = null;

  function rendreBase() {
    var q = normaliser(rechercheBase.value.trim());
    var html = '';
    BASE.forEach(function (b, i) {
      var id = 'base-' + b[0] + '|' + b[1] + '|' + b[4];
      if (q && normaliser(b[0] + ' ' + b[1]).indexOf(q) < 0) return;
      var c = cuissonDe(id, b[2], b[3]);
      html += '<button class="ligne-base" data-base="' + i + '"><span class="al">' + echapper(b[0]) +
        '<small>' + echapper(b[1] ? b[1] + ' · ' : '') + echapper(b[4]) + '</small></span>' +
        '<span class="v' + (c.modifTemp ? ' modifie' : '') + '">' + echapper(c.temp) + '</span>' +
        '<span class="v' + (c.modifTemps ? ' modifie' : '') + '">' + echapper(c.temps) + '</span></button>';
      if (baseOuverte === i) {
        html += '<div class="edit-base">' +
          '<label>Température<input id="b-temp" value="' + echapper(c.temp) + '"></label>' +
          '<label>Temps<input id="b-temps" value="' + echapper(c.temps) + '"></label>' +
          '<button class="btn-principal" id="b-save">Enregistrer</button>' +
          '<button class="btn-secondaire" id="b-reset">Origine : ' + echapper(b[2] + ', ' + b[3]) + '</button></div>';
      }
    });
    document.getElementById('liste-base').innerHTML = html || '<p class="vide">Aucun aliment ne correspond.</p>';
    if (baseOuverte !== null && document.getElementById('b-save')) {
      var b = BASE[baseOuverte], id = 'base-' + b[0] + '|' + b[1] + '|' + b[4];
      document.getElementById('b-save').onclick = function () {
        var t = document.getElementById('b-temp').value.trim();
        var d = document.getElementById('b-temps').value.trim();
        var reg = {};
        if (t && t !== b[2]) reg.temp = t;
        if (d && d !== b[3]) reg.temps = d;
        if (reg.temp || reg.temps) etat.reglages[id] = reg; else delete etat.reglages[id];
        ecrire('reglages', etat.reglages);
        baseOuverte = null;
        rendreBase();
      };
      document.getElementById('b-reset').onclick = function () {
        delete etat.reglages[id];
        ecrire('reglages', etat.reglages);
        baseOuverte = null;
        rendreBase();
      };
    }
  }
  document.getElementById('liste-base').addEventListener('click', function (e) {
    var l = e.target.closest('[data-base]');
    if (!l) return;
    var i = Number(l.getAttribute('data-base'));
    baseOuverte = baseOuverte === i ? null : i;
    rendreBase();
  });

  /* ---------- Démarrage ---------- */
  afficherEcran('stock');
})();
