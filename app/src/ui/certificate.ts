import type { Certificate } from '../save/types';
import { exportCertificate, downloadCertificate } from '../platform/bridge';

const SITE_NAMES: Record<Certificate['siteId'], string> = {
  quarry: 'Quarry', road: 'Road Crew', skyline: 'Skyline', snow: 'Snow Ridge', gold: 'Gold Hill',
};

export function certificateDate(earnedAt: string): string {
  const date = new Date(earnedAt);
  if (!Number.isFinite(date.getTime())) throw new Error('Certificate date is invalid.');
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(date);
}

export async function renderCertificate(certificate: Certificate, siteName = SITE_NAMES[certificate.siteId]): Promise<Blob> {
  if (!certificate.playerName.trim() || !siteName.trim()) throw new Error('Certificate name and job site are required.');
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 1100;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Certificate image could not be created.');
  context.fillStyle = '#fff9e9';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#f3bd3e';
  context.fillRect(32, 32, 1536, 1036);
  context.fillStyle = '#fffaf0';
  context.fillRect(54, 54, 1492, 992);
  context.strokeStyle = '#a9552b';
  context.lineWidth = 8;
  context.strokeRect(82, 82, 1436, 936);
  context.textAlign = 'center';
  context.fillStyle = '#a9552b';
  context.font = 'bold 42px system-ui, sans-serif';
  context.fillText('MIGHTY BUILDERS CONSTRUCTION', 800, 205);
  context.fillStyle = '#283b4c';
  context.font = 'bold 92px Georgia, serif';
  context.fillText('Certificate of Achievement', 800, 350);
  context.font = '38px system-ui, sans-serif';
  context.fillText('This certificate is proudly awarded to', 800, 455);
  context.fillStyle = '#a9552b';
  context.font = 'bold 76px Georgia, serif';
  context.fillText(certificate.playerName, 800, 565);
  context.fillStyle = '#283b4c';
  context.font = '38px system-ui, sans-serif';
  context.fillText('for completing the job at', 800, 650);
  context.font = 'bold 58px system-ui, sans-serif';
  context.fillText(siteName, 800, 735);
  const sealX = 800;
  const sealY = 890;
  context.beginPath();
  context.arc(sealX, sealY, 72, 0, Math.PI * 2);
  context.fillStyle = '#d99b18';
  context.fill();
  context.lineWidth = 8;
  context.strokeStyle = '#a9552b';
  context.stroke();
  context.fillStyle = '#fffaf0';
  context.font = 'bold 32px system-ui, sans-serif';
  context.fillText('SEALED', sealX, sealY + 11);
  context.fillStyle = '#283b4c';
  context.font = '28px system-ui, sans-serif';
  context.fillText(certificateDate(certificate.earnedAt), 800, 990);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Certificate PNG encoding failed.')), 'image/png'));
}

export async function saveCertificatePng(certificate: Certificate): Promise<void> {
  const blob = await renderCertificate(certificate);
  const filename = `${certificate.playerName}-${SITE_NAMES[certificate.siteId]}-certificate.png`;
  if (await exportCertificate(filename, new Uint8Array(await blob.arrayBuffer()))) return;
  downloadCertificate(blob, filename);
}

export function createCertificateCard(certificate: Certificate, onBack: () => void): HTMLElement {
  const card = document.createElement('article');
  card.className = 'certificate-card';
  card.setAttribute('aria-labelledby', 'certificate-title');
  const heading = document.createElement('h2');
  heading.id = 'certificate-title';
  heading.textContent = 'Certificate of Achievement';
  const player = document.createElement('p');
  player.textContent = certificate.playerName;
  player.className = 'certificate-player';
  const site = document.createElement('p');
  site.textContent = SITE_NAMES[certificate.siteId];
  const date = document.createElement('p');
  date.textContent = certificateDate(certificate.earnedAt);
  const seal = document.createElement('p');
  seal.className = 'certificate-seal';
  seal.textContent = 'SEALED';
  const actions = document.createElement('div');
  actions.className = 'certificate-actions';
  const save = document.createElement('button');
  save.type = 'button';
  save.textContent = 'Download certificate PNG';
  save.addEventListener('click', () => { void saveCertificatePng(certificate); });
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = 'Back to map';
  back.addEventListener('click', onBack);
  actions.append(save, back);
  card.append(heading, player, site, date, seal, actions);
  return card;
}
