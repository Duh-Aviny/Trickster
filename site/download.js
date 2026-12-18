const repository = 'Duh-Aviny/Trickster';
const download = document.querySelector('#download');
const details = document.querySelector('#download-details');

async function showLatestInstaller() {
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) return;

  const release = await response.json();
  const tag = release.tag_name;
  if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag)) return;

  const version = tag.slice(1);
  const filename = `Trickster-Instalador-${version}.exe`;
  const url = `https://github.com/${repository}/releases/download/${tag}/${filename}`;
  if (!Array.isArray(release.assets)) return;
  const installer = release.assets.find(
    (asset) =>
      asset.name === filename && asset.browser_download_url === url && asset.state === 'uploaded',
  );
  if (!installer) return;

  download.href = url;
  details.textContent = `Windows 64 bits · Versão ${version}`;
}

// Se a consulta falhar, o link do HTML abre a release mais recente.
showLatestInstaller().catch(() => {});
