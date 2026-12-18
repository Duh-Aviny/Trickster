/**
 * Hook do electron-builder executado depois de montar a pasta do app e antes do instalador.
 * Coloca o ícone e as informações de versão no "Trickster.exe" usando resedit
 * (JavaScript puro — não precisa de Wine no Linux).
 */
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const ResEdit = await import('resedit');
  const { NtExecutable, NtExecutableResource, Resource, Data } = ResEdit;

  const productName = context.packager.appInfo.productName;
  const version = context.packager.appInfo.version;
  const exePath = path.join(context.appOutDir, `${productName}.exe`);
  const iconPath = path.join(context.packager.info.buildResourcesDir, 'icon.ico');

  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);

  // Ícone (substitui o ícone padrão do Electron, grupo 1).
  const iconFile = Data.IconFile.from(fs.readFileSync(iconPath));
  const existing = Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = existing.length > 0 ? existing[0].id : 1;
  const lang = existing.length > 0 ? existing[0].lang : 1033;
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    groupId,
    lang,
    iconFile.icons.map((i) => i.data),
  );

  // Informações de versão (Propriedades → Detalhes no Windows).
  const [vi] = Resource.VersionInfo.fromEntries(res.entries);
  if (vi) {
    const parts = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
    while (parts.length < 4) parts.push(0);
    vi.setFileVersion(parts[0], parts[1], parts[2], parts[3], 1033);
    vi.setProductVersion(parts[0], parts[1], parts[2], parts[3], 1033);
    const langs = vi.getAllLanguagesForStringValues();
    for (const l of langs) {
      vi.setStringValues(l, {
        FileDescription: productName,
        ProductName: productName,
        CompanyName: productName,
        LegalCopyright: 'Copyright (c) Aviny',
        OriginalFilename: `${productName}.exe`,
        InternalName: productName,
        FileVersion: version,
        ProductVersion: version,
      });
    }
    vi.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.info(`  • afterPack: ícone e versão aplicados em ${path.basename(exePath)}`);
};
