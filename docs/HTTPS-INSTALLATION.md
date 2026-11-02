# Accès HTTPS et installation du certificat

L'application est servie par Nginx en HTTP (port 80) **et** en HTTPS (port 443).
Le certificat HTTPS est signé par une autorité locale propre au projet
(`SGCFC-INM Local CA`).

> Un certificat signé par une autorité locale n'est **pas** reconnu
> automatiquement par les autres appareils. Chaque poste / téléphone doit
> installer le certificat de l'autorité **une seule fois**.

---

## Option 1 — La plus simple : utiliser HTTP

Sur n'importe quel appareil du réseau interne :

```
http://10.40.196.222
```

Aucune installation, aucun avertissement bloquant. Le navigateur affiche
« Non sécurisé » (comportement normal du HTTP), mais l'application fonctionne
entièrement.

À privilégier pour un déploiement interne où l'on ne souhaite pas installer
de certificat sur les téléphones.

---

## Option 2 — HTTPS sans avertissement : installer le certificat

### 1. Télécharger le certificat

Depuis l'appareil concerné, ouvrir :

```
http://10.40.196.222/ca.crt
```

Le fichier `SGCFC-INM-Local-CA.crt` est téléchargé.

### Windows (autre PC)

1. Double-cliquer sur le fichier téléchargé.
2. **Installer le certificat** → **Ordinateur local** → **Suivant**.
3. **Placer tous les certificats dans le magasin suivant** →
   **Parcourir** → **Autorités de certification racines de confiance**.
4. **Suivant** → **Terminer** → confirmer.
5. Fermer complètement le navigateur, puis le rouvrir.

En PowerShell **administrateur** :

```powershell
certutil -addstore -f Root .\SGCFC-INM-Local-CA.crt
```

### Android

1. Télécharger le fichier (étape 1) — il arrive dans **Téléchargements**.
2. **Paramètres** → **Sécurité** → **Chiffrement et identifiants**
   (le libellé varie selon la marque) → **Installer un certificat** →
   **Certificat CA**.
3. Choisir le fichier téléchargé et confirmer (un code de verrouillage peut
   être demandé).
4. Rouvrir Chrome et aller sur `https://10.40.196.222`.

Un message « Le réseau peut être surveillé » apparaît : c'est normal dès
qu'un certificat utilisateur est installé. Il ne bloque pas la navigation.

### iPhone / iPad

1. Télécharger le fichier avec **Safari** (pas Chrome).
2. **Réglages** → **Profil téléchargé** → **Installer** → saisir le code.
3. **Réglages** → **Général** → **Informations** →
   **Réglages de confiance des certificats** → activer la confiance complète
   pour **SGCFC-INM Local CA**.
4. Fermer puis rouvrir Safari.

### Firefox (ordinateur)

Firefox possède son propre magasin de certificats :

1. **Paramètres** → **Vie privée et sécurité** → **Certificats** →
   **Afficher les certificats**.
2. Onglet **Autorités** → **Importer** → sélectionner le fichier.
3. Cocher « Confirmer cette autorité pour identifier des sites web ».

---

## Vérification

Après installation, l'adresse suivante doit s'ouvrir avec un cadenas,
sans page d'avertissement :

```
https://10.40.196.222
```

---

## Si l'adresse IP du serveur change

Le certificat contient l'adresse IP actuelle. En cas de changement de réseau,
exécuter sur le PC serveur :

```powershell
.\generer_certificat.ps1
```

Le script :

- détecte les adresses IPv4 locales ;
- réutilise **la même autorité** (aucune réinstallation sur les appareils) ;
- régénère le certificat serveur ;
- redémarre Nginx.

---

## Sécurité

- `certs-ca/ca.key` est la clé privée de l'autorité : **ne jamais la diffuser**
  ni la committer (elle est déjà dans `.gitignore`). Sauvegardez-la : sans
  elle, il faudra recréer une autorité et réinstaller le certificat partout.
- N'installez ce certificat que sur des appareils de confiance : une autorité
  installée permet techniquement d'identifier n'importe quel site auprès de
  l'appareil.
- Pour un accès depuis Internet, utilisez plutôt un certificat public
  (Let's Encrypt) avec un nom de domaine : il est reconnu par tous les
  appareils sans installation.
