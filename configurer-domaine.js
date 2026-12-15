/**
 * Utilitaire rapide pour personnaliser ton nom de domaine .com dans index.html, robots.txt et sitemap.xml
 * Usage : node configurer-domaine.js mon-domaine.com
 */
const fs = require('fs');
const path = require('path');

const rawArg = (process.argv[2] || '').trim();
if (!rawArg) {
  console.log('Usage : node configurer-domaine.js ton-domaine.com');
  process.exit(1);
}

const cleanHost = rawArg.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const fullOrigin = `https://${cleanHost}`;

for (const file of ['index.html', 'robots.txt', 'sitemap.xml']) {
  const fp = path.join(__dirname, file);
  if (!fs.existsSync(fp)) continue;
  const content = fs.readFileSync(fp, 'utf8').replace(/https:\/\/iledujurassic\.com/g, fullOrigin);
  fs.writeFileSync(fp, content, 'utf8');
  console.log(`✅ Domaine mis à jour vers ${fullOrigin} dans ${file}`);
}
