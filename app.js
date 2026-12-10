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
  var VERSION_APP = 6; // à garder égal au numéro de VERSION dans sw.js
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
    // tous les ingrédients cités (obligatoires et facultatifs), pour le lien depuis « Cuissons »
    r.idsObl = {}; r.idsTous = {};
    r.ing.forEach(function (l) {
      (l[0] || '').trim().split(/\s+/).forEach(function (tok) {
        if (!tok) return;
        var opt = tok.charAt(0) === '?';
        tok.replace(/^\?/, '').split('|').forEach(function (id) { r.idsTous[id] = true; if (!opt) r.idsObl[id] = true; });
      });
    });
    r.texteNom = normaliser(r.nom);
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

  /* ---------- Saisie de température : chiffres seulement, « °C » ajouté automatiquement ---------- */
  function champTemp(id, valeur) {
    var m = String(valeur).match(/^\s*(\d+)\s*°?\s*C?\s*$/i); // « 180 °C » -> 180 ; « 160 puis 180 °C » -> vide
    var n = m ? m[1] : '';
    return '<label>Température<span class="champ-temp"><input id="' + id + '" class="temp-num" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="3" value="' + n + '" placeholder="ex. 180">' +
      '<span>°C</span></span><small class="alerte-temp"' + (Number(n) > 200 ? '' : ' hidden') + '>Plus de 200 °C : au-delà du maximum de votre Philips.</small></label>';
  }
  function formaterTemp(saisie) {
    var n = String(saisie).replace(/\D/g, '');
    return n ? Number(n) + ' °C' : '';
  }
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!el.classList || !el.classList.contains('temp-num')) return;
    var propre = el.value.replace(/\D/g, '').slice(0, 3);
    if (propre !== el.value) el.value = propre;
    var alerte = el.parentNode.parentNode.querySelector('.alerte-temp');
    if (alerte) alerte.hidden = !(Number(propre) > 200);
  });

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

  var rayonsOuverts = {}; // rayons dépliés (mémoire de la session)

  function rendreStock() {
    var q = normaliser(rechercheIng.value.trim());
    var html = '';
    ORDRE_RAYONS.forEach(function (rayon) {
      var tous = INGREDIENTS.filter(function (l) { return l[2] === rayon; });
      var items = q ? tous.filter(function (l) { return normaliser(l[1]).indexOf(q) >= 0; }) : tous;
      if (!items.length) return;
      var ouvert = q ? true : !!rayonsOuverts[rayon];
      var nbC = tous.filter(function (l) { return etat.stock[l[0]] && !etat.toujours[l[0]]; }).length;
      var nbP = tous.filter(function (l) { return etat.toujours[l[0]]; }).length;
      var compte = [];
      if (nbC) compte.push(nbC + ' coché' + (nbC > 1 ? 's' : ''));
      if (nbP) compte.push(nbP + ' 📌');
      html += '<div class="rayon' + (ouvert ? ' ouvert' : '') + '">' +
        '<button class="tete-rayon" data-rayon="' + echapper(rayon) + '"' + (q ? ' disabled' : '') + '>' +
        '<span class="fleche">' + (ouvert ? '▾' : '▸') + '</span>' + echapper(rayon) +
        '<span class="compte">' + compte.join(' · ') + '</span></button>';
      if (ouvert) {
        html += '<div class="ings">';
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
        html += '</div>';
      }
      html += '</div>';
    });
    document.getElementById('liste-ing').innerHTML = html || '<p class="vide">Aucun ingrédient ne correspond.</p>';
    majResumeStock();
  }
  function majResumeStock() {
    var nb = Object.keys(etat.stock).filter(function (k) { return etat.stock[k]; }).length;
    var nbT = Object.keys(etat.toujours).filter(function (k) { return etat.toujours[k]; }).length;
    document.getElementById('resume-stock').textContent =
      nb + ' ingrédient(s) coché(s) · ' + nbT + ' toujours en stock 📌';
    document.getElementById('version-app').textContent = 'version ' + VERSION_APP;
  }

  document.getElementById('liste-ing').addEventListener('click', function (e) {
    var tete = e.target.closest('[data-rayon]');
    if (tete) {
      var ray = tete.getAttribute('data-rayon');
      rayonsOuverts[ray] = !rayonsOuverts[ray];
      rendreStock();
      return;
    }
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
    rendreStock();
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

  /* Ingrédients cochés (hors 📌 « toujours en stock ») que la recette utilise. */
  function utilises(r) {
    var noms = [];
    Object.keys(etat.stock).forEach(function (id) {
      if (etat.stock[id] && !etat.toujours[id] && r.idsTous[id]) noms.push(ING[id] ? ING[id].nom : id);
    });
    return noms;
  }

  function carte(r, manquants, facultatifIci, utilise) {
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
      (utilise && utilise.length ? '<span class="utilise">✔ Utilise : ' + echapper(utilise.join(', ')) + '</span>' : '') +
      badge + (facultatifIci ? '<span class="badge option">' + echapper(facultatifIci) + ' : facultatif ici</span>' : '') + '</button>';
  }

  /* Filtre « Recettes avec : <aliment> » venu de l'onglet Cuissons (non mémorisé). */
  var filtreAliment = null; // {titre, ids:[...], mot:'...'}
  function lienAliment(r) {
    // 2 = ingrédient obligatoire (ou nom de recette), 1 = seulement facultatif, 0 = absent
    var fa = filtreAliment;
    if (fa.mot) return r.texteNom.indexOf(fa.mot) >= 0 ? 2 : 0;
    var res = 0;
    fa.ids.forEach(function (id) { if (r.idsObl[id]) res = 2; else if (r.idsTous[id] && res < 1) res = 1; });
    return res;
  }
  document.getElementById('bandeau-aliment').addEventListener('click', function (e) {
    if (!e.target.closest('button')) return;
    filtreAliment = null;
    rendreRecettes();
  });

  function rendreRecettes() {
    majBoutonsFiltres();
    var bandeau = document.getElementById('bandeau-aliment');
    if (filtreAliment) {
      bandeau.innerHTML = '<span>🍽️ Recettes avec : ' + echapper(filtreAliment.titre) + '</span><button aria-label="Retirer ce filtre">✕</button>';
      bandeau.hidden = false;
    } else { bandeau.innerHTML = ''; bandeau.hidden = true; }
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
      var lien = filtreAliment ? lienAliment(r) : 2;
      if (!lien) return;
      var u = utilises(r);
      liste.push({ r: r, m: m, opt: lien === 1, u: u, avec: u.length > 0 });
    });
    var note = function (x) { return (etat.notes[x.r.id] && etat.notes[x.r.id].etoiles) || 0; };
    var nbCoches = Object.keys(etat.stock).filter(function (id) { return etat.stock[id] && !etat.toujours[id]; }).length;
    var grouper = f.tri === 'pertinence' && nbCoches > 0;
    liste.sort(function (a, b) {
      if (a.opt !== b.opt) return a.opt ? 1 : -1; // ingrédient obligatoire d'abord
      if (grouper && a.avec !== b.avec) return a.avec ? -1 : 1; // recettes avec mes ingrédients cochés d'abord
      if (f.tri === 'note') return note(b) - note(a) || a.m.length - b.m.length || a.r.nom.localeCompare(b.r.nom);
      if (f.tri === 'duree') return dureeDe(a.r) - dureeDe(b.r) || a.r.nom.localeCompare(b.r.nom);
      if (f.tri === 'nom') return a.r.nom.localeCompare(b.r.nom);
      return a.m.length - b.m.length || b.u.length - a.u.length || note(b) - note(a) || a.r.nom.localeCompare(b.r.nom);
    });
    var nbStock = Object.keys(etat.stock).length;
    document.getElementById('compte-rec').textContent = liste.length + ' recette(s) sur ' + RECETTES.length +
      (nbStock === 0 ? ' — astuce : cochez vos ingrédients dans le garde-manger.' : '');
    var html = [];
    var nbAvec = liste.filter(function (x) { return x.avec; }).length;
    if (grouper && nbAvec === 0 && liste.length) {
      html.push('<p class="separateur">Aucune recette avec vos ingrédients cochés ne correspond aux filtres. ' +
        'Choisissez « Toutes » en haut pour en voir plus.</p>');
    }
    liste.forEach(function (x, i) {
      if (grouper && !x.avec && nbAvec > 0 && (i === 0 || liste[i - 1].avec)) {
        html.push('<p class="separateur">Autres recettes (n\'utilisent rien de ce que vous avez coché)</p>');
      }
      html.push(carte(x.r, x.m, x.opt ? filtreAliment.titre : '', x.u));
    });
    document.getElementById('liste-rec').innerHTML = liste.length
      ? html.join('')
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
      champTemp('in-temp', c.temp) +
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
      var t = formaterTemp(document.getElementById('in-temp').value);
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
  // Regroupe les lignes d'un même aliment (venant de plusieurs livrets) sous un seul titre,
  // et relie chaque groupe aux ingrédients (ids) ou à un mot du nom des recettes (mot).
  var GROUPES_BASE = [
    { titre: 'Steak / entrecôte', re: /^steak|entrecote/, ids: ['steak'] },
    { titre: 'Burger / steak haché', re: /burger/, ids: ['steak_hache', 'boeuf_hache'] },
    { titre: 'Boulettes de viande', re: /boulettes/, ids: ['boeuf_hache', 'porc_hache', 'agneau_hache'] },
    { titre: 'Bacon / pancetta / jambon cru', re: /bacon|pancetta|jambon de parme/, ids: ['bacon', 'lardons', 'jambon_cru'] },
    { titre: 'Saucisses', re: /^saucisse/, ids: ['saucisse', 'merguez'] },
    { titre: 'Porc (filet, côtes)', re: /porc/, ids: ['porc_filet', 'porc_cote', 'porc_roti'] },
    { titre: 'Côtes d’agneau', re: /agneau/, ids: ['agneau'] },
    { titre: 'Saumon', re: /saumon/, ids: ['saumon'] },
    { titre: 'Poisson blanc (cabillaud, tilapia…)', re: /cabillaud|tilapia|espadon|poisson entier/, ids: ['cabillaud', 'poisson_blanc'] },
    { titre: 'Poisson pané', re: /poisson pane/, ids: ['poisson_pane'] },
    { titre: 'Crevettes', re: /crevettes/, ids: ['crevettes'] },
    { titre: 'Frites surgelées', re: /frites surgelees/, ids: ['frites_surgelees'] },
    { titre: 'Frites fraîches', re: /frites (maison|fraiches)/, ids: ['pdt'] },
    { titre: 'Pommes de terre (potatoes, quartiers, grenaille)', re: /potatoes|pomme de terre|pommes de terre/, ids: ['pdt'] },
    { titre: 'Patate douce', re: /patate douce/, ids: ['patate_douce'] },
    { titre: 'Poulet entier', re: /poulet entier/, ids: ['poulet_entier'] },
    { titre: 'Ailes de poulet', re: /ailes de poulet/, ids: ['poulet_ailes'] },
    { titre: 'Cuisses / pilons de poulet', re: /pilon|cuisse/, ids: ['poulet_cuisse', 'poulet_pilon'] },
    { titre: 'Blanc / escalope de poulet', re: /blanc de poulet|escalope/, ids: ['poulet_blanc'] },
    { titre: 'Nuggets / croquettes de poulet surgelés', re: /nuggets|croquettes de poulet/, ids: ['nuggets_surgeles'] },
    { titre: 'Brocoli, chou-fleur', re: /brocoli|chou-fleur/, ids: ['brocoli', 'chou_fleur'] },
    { titre: 'Courgettes / légumes du soleil', re: /courgette|legumes du soleil/, ids: ['courgette', 'aubergine', 'poivron'] },
    { titre: 'Carottes', re: /carotte/, ids: ['carotte'] },
    { titre: 'Choux de Bruxelles', re: /bruxelles/, ids: ['choux_bruxelles'] },
    { titre: 'Courge musquée', re: /courge/, ids: ['courge'] },
    { titre: 'Maïs (épi)', re: /^mais/, ids: ['mais'] },
    { titre: 'Œufs durs', re: /ufs durs/, ids: ['oeuf'] },
    { titre: 'Croissants surgelés', re: /croissant/, ids: ['viennoiserie_surgelee', 'croissant'] },
    { titre: 'Pizza surgelée', re: /pizza/, ids: ['pizza_surgelee'] },
    { titre: 'Brownies', re: /brownie/, mot: 'brownie' },
    { titre: 'Muffins / cupcakes', re: /muffin|cupcake/, mot: 'muffin' },
    { titre: 'Gâteau', re: /^gateau/, mot: 'gateau' },
    { titre: 'Petits pains à la cannelle', re: /cannelle/, mot: 'cannelle' },
    { titre: 'Pommes au four', re: /pommes au four/, ids: ['pomme'] },
    { titre: 'Pain grillé / croque', re: /pain grille|croque/, ids: ['pain'] },
    { titre: 'Rondelles d’oignon', re: /rondelles/, mot: 'rondelles' }
  ];
  function normBase(s) { return normaliser(s).replace(/[’']/g, ' '); }
  var GROUPES = []; // [{titre, ids, mot, lignes:[index BASE], nb}]
  (function () {
    var parTitre = {};
    BASE.forEach(function (b, i) {
      var n = normBase(b[0]);
      var g = null;
      for (var k = 0; k < GROUPES_BASE.length; k++) if (GROUPES_BASE[k].re.test(n)) { g = GROUPES_BASE[k]; break; }
      var titre = g ? g.titre : b[0];
      if (!parTitre[titre]) {
        parTitre[titre] = { titre: titre, ids: g && g.ids, mot: g && g.mot, lignes: [] };
        GROUPES.push(parTitre[titre]);
      }
      parTitre[titre].lignes.push(i);
    });
    GROUPES.sort(function (a, b) { return a.titre.localeCompare(b.titre); });
    GROUPES.forEach(function (g) {
      g.nb = 0;
      if (!g.ids && !g.mot) return;
      filtreAliment = g;
      RECETTES.forEach(function (r) { if (lienAliment(r)) g.nb++; });
      filtreAliment = null;
    });
  })();

  var rechercheBase = document.getElementById('recherche-base');
  rechercheBase.addEventListener('input', rendreBase);
  var baseOuverte = null;

  function idBase(b) { return 'base-' + b[0] + '|' + b[1] + '|' + b[4]; }

  function rendreBase() {
    var q = normaliser(rechercheBase.value.trim());
    var html = '';
    GROUPES.forEach(function (g, gi) {
      var lignes = g.lignes;
      if (q && normaliser(g.titre).indexOf(q) < 0) {
        lignes = lignes.filter(function (i) { return normaliser(BASE[i][0] + ' ' + BASE[i][1]).indexOf(q) >= 0; });
        if (!lignes.length) return;
      }
      html += '<div class="groupe-base"><div class="titre-base"><h3>' + echapper(g.titre) + '</h3>' +
        (g.nb ? '<button class="voir-rec" data-voir="' + gi + '">🍽️ Recettes (' + g.nb + ')</button>' : '') + '</div>';
      lignes.forEach(function (i) {
        var b = BASE[i];
        var c = cuissonDe(idBase(b), b[2], b[3]);
        var detail = (b[0] !== g.titre ? b[0] + ' · ' : '') + (b[1] ? b[1] + ' · ' : '') + b[4];
        html += '<button class="ligne-base" data-base="' + i + '"><span class="al"><small>' + echapper(detail) + '</small></span>' +
          '<span class="v' + (c.modifTemp ? ' modifie' : '') + '">' + echapper(c.temp) + '</span>' +
          '<span class="v' + (c.modifTemps ? ' modifie' : '') + '">' + echapper(c.temps) + '</span></button>';
        if (baseOuverte === i) {
          html += '<div class="edit-base">' +
            champTemp('b-temp', c.temp) +
            '<label>Temps<input id="b-temps" value="' + echapper(c.temps) + '"></label>' +
            '<button class="btn-principal" id="b-save">Enregistrer</button>' +
            '<button class="btn-secondaire" id="b-reset">Origine : ' + echapper(b[2] + ', ' + b[3]) + '</button></div>';
        }
      });
      html += '</div>';
    });
    document.getElementById('liste-base').innerHTML = html || '<p class="vide">Aucun aliment ne correspond.</p>';
    if (baseOuverte !== null && document.getElementById('b-save')) {
      var b = BASE[baseOuverte], id = idBase(b);
      document.getElementById('b-save').onclick = function () {
        var t = formaterTemp(document.getElementById('b-temp').value);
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
    var v = e.target.closest('[data-voir]');
    if (v) {
      filtreAliment = GROUPES[Number(v.getAttribute('data-voir'))];
      etat.filtres.manque = 99; // montrer aussi les recettes où il manque des ingrédients
      ecrire('filtres', etat.filtres);
      document.getElementById('recherche-rec').value = '';
      afficherEcran('recettes');
      window.scrollTo(0, 0);
      return;
    }
    var l = e.target.closest('[data-base]');
    if (!l) return;
    var i = Number(l.getAttribute('data-base'));
    baseOuverte = baseOuverte === i ? null : i;
    rendreBase();
  });

  /* ---------- Démarrage ---------- */
  afficherEcran('stock');
})();
