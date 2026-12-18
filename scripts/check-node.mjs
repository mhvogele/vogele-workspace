// Prüft vor Installation, Build und Start die Node-Version (bewusst einfach, läuft auch auf altem Node).
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(
    `\nVOGELE Workspace braucht Node.js 22.13 oder neuer. Installiert ist ${process.versions.node}.\n` +
      'Bitte Node.js 22 LTS von https://nodejs.org installieren, das Terminal neu öffnen und mit "node -v" prüfen.\n'
  );
  process.exit(1);
}
