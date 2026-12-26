import { printFinancialDocument } from './financialPrint';
import { getLanguage, t } from '../i18n';
import { loadFeeGrid, linesFor, includedTotal } from '../config/feeGrid';
import type { FeeLine } from '../services/api';
import { effectiveFees, school, programs, programFor, itemLabels, money, transportTrips } from '../config/school';
export const escapeHtml = (v:unknown) => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function letterhead(title:string,year=school.year) {
  return `<header><img src="${escapeHtml(new URL(school.logo,window.location.origin).href)}" alt="${escapeHtml(school.name)}"><div><h1>${escapeHtml(school.name)}</h1><p>${escapeHtml(school.address)}</p><p>${escapeHtml(school.phones.join(' / '))}</p><p>${escapeHtml(school.email)} · ${escapeHtml(school.website)}</p></div></header><div class="document-title"><h2>${escapeHtml(title)}</h2><span>${escapeHtml(year)}</span></div>`;
}
const DOCUMENT_CSS = `@page{size:A4;margin:15mm}*{box-sizing:border-box}body{font:12px/1.5 Arial,sans-serif;color:#172c25;margin:0}header{display:flex;align-items:center;gap:20px;border-bottom:2px solid #167341;padding-bottom:12px}header img{width:120px;height:115px;object-fit:contain}header h1{font-size:17px;text-transform:uppercase;margin:0;color:#14532d}header p{font-size:11px;margin:3px 0}.document-title{display:flex;justify-content:space-between;align-items:center;margin:16px 0;background:#ecfdf5;padding:12px}.document-title h2{margin:0;font-size:17px}h3{font-size:13px;color:#14532d;border-bottom:1px solid #cbd5e1;padding-bottom:5px;break-after:avoid}section{margin-bottom:15px;break-inside:avoid}table{width:100%;border-collapse:collapse}th,td{padding:7px;border:1px solid #d1ddd5;text-align:start}th{background:#ecfdf5}ul{padding-inline-start:18px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.muted{color:#586a60}.signatures{display:flex;justify-content:space-between;margin-top:30px;padding-top:20px;border-top:1px dashed #9ca3af}footer{margin-top:20px;text-align:center;color:#64748b;font-size:10px}.total{font-weight:bold;background:#ecfdf5}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;
/** The whole A4 document (letterhead, body, footer); printed at once when `autoPrint`. */
export function schoolDocumentHtml(title:string,body:string,year=school.year,autoPrint=true,extraCss='') {
  return `<!doctype html><html lang="${getLanguage()}" dir="${getLanguage()==='ar'?'rtl':'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${DOCUMENT_CSS}${extraCss}</style></head><body>${letterhead(title,year)}${body}<footer>${escapeHtml(school.phones.join(' / '))} · ${escapeHtml(school.email)}</footer>${autoPrint?`<script>window.addEventListener('load',()=>{window.focus();window.print()})</script>`:''}</body></html>`;
}
export function printSchoolDocument(title:string,body:string,year=school.year) {
  const w=window.open('','_blank','width=900,height=850');if(!w){window.alert(t('Allow pop-ups to print the receipt.'));return;}w.opener=null;
  w.document.write(schoolDocumentHtml(title,body,year));w.document.close();
}
/**
 * Same, when the body needs data loaded first (the director's stamp and signature): the window opens at
 * the click (otherwise the pop-up blocker stops it), then it is filled once the data is there.
 */
export async function printSchoolDocumentLater(title:string,body:()=>Promise<string>,year=school.year,extraCss='') {
  const w=window.open('','_blank','width=900,height=850');if(!w){window.alert(t('Allow pop-ups to print the receipt.'));return;}w.opener=null;
  w.document.write(`<p style="font:14px Arial;padding:2em">${escapeHtml(t('Préparation du document…'))}</p>`);
  try { const html=schoolDocumentHtml(title,await body(),year,true,extraCss); w.document.open(); w.document.write(html); w.document.close(); }
  catch { w.close(); window.alert(t('An error occurred.')); }
}
/** Several documents in one (e.g. every report card of a class): each one on its own A4 page, with the letterhead. */
export function schoolDocumentsHtml(title:string,pages:string[],year=school.year,autoPrint=true,extraCss='') {
  const footer=`<footer>${escapeHtml(school.phones.join(' / '))} · ${escapeHtml(school.email)}</footer>`;
  const body=pages.map(page=>`<section class="school-page">${letterhead(title,year)}${page}${footer}</section>`).join('');
  return `<!doctype html><html lang="${getLanguage()}" dir="${getLanguage()==='ar'?'rtl':'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${DOCUMENT_CSS}${extraCss}.school-page{break-after:page;page-break-after:always}.school-page:last-child{break-after:auto;page-break-after:auto}</style></head><body>${body}${autoPrint?`<script>window.addEventListener('load',()=>{window.focus();window.print()})</script>`:''}</body></html>`;
}
/** Prints several documents at once: the window opens at the click, then is filled once `pages` are loaded. */
export async function printSchoolDocumentsLater(title:string,pages:()=>Promise<string[]>,year=school.year,extraCss='') {
  const w=window.open('','_blank','width=900,height=850');if(!w){window.alert(t('Allow pop-ups to print the receipt.'));return;}w.opener=null;
  w.document.write(`<p style="font:14px Arial;padding:2em">${escapeHtml(t('Préparation du document…'))}</p>`);
  try { const html=schoolDocumentsHtml(title,await pages(),year,true,extraCss); w.document.open(); w.document.write(html); w.document.close(); }
  catch (error) { w.close(); throw error; }
}
/** Several documents in one PDF file: each one starts on a new A4 page (a long one continues on the next pages). */
export async function downloadSchoolDocuments(title:string,pages:string[],fileName:string,year=school.year,extraCss='') {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const frame=document.createElement('iframe');frame.setAttribute('aria-hidden','true');
  Object.assign(frame.style,{position:'fixed',left:'-10000px',top:'0',width:'180mm',height:'297mm',border:'0'});
  document.body.appendChild(frame);
  try {
    const doc=frame.contentDocument!;doc.open();doc.write(schoolDocumentsHtml(title,pages,year,false,extraCss));doc.close();
    doc.body.style.background='#fff';
    await Promise.all(Array.from(doc.images).map(image=>image.complete?Promise.resolve():new Promise(done=>{image.onload=image.onerror=()=>done(null);})));
    const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
    let first=true;
    for (const section of Array.from(doc.querySelectorAll<HTMLElement>('.school-page'))) {
      const canvas=await html2canvas(section,{scale:2,backgroundColor:'#ffffff',useCORS:true,logging:false,windowWidth:doc.body.scrollWidth});
      const width=180,pageHeight=277,pxPerMm=canvas.width/width,slice=Math.floor(pageHeight*pxPerMm);
      for(let top=0;top<canvas.height;top+=slice){
        const part=document.createElement('canvas');part.width=canvas.width;part.height=Math.min(slice,canvas.height-top);
        part.getContext('2d')!.drawImage(canvas,0,top,canvas.width,part.height,0,0,canvas.width,part.height);
        if(!first)pdf.addPage(); first=false;
        pdf.addImage(part.toDataURL('image/jpeg',0.9),'JPEG',15,10,width,part.height/pxPerMm);
      }
    }
    pdf.save(fileName);
  } finally { frame.remove(); }
}
/** The document as a PDF file (A4 pages), images loaded first. */
export async function downloadSchoolDocument(title:string,body:string,fileName:string,year=school.year,extraCss='') {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const frame=document.createElement('iframe');frame.setAttribute('aria-hidden','true');
  Object.assign(frame.style,{position:'fixed',left:'-10000px',top:'0',width:'180mm',height:'297mm',border:'0'});
  document.body.appendChild(frame);
  try {
    const doc=frame.contentDocument!;doc.open();doc.write(schoolDocumentHtml(title,body,year,false,extraCss));doc.close();
    doc.body.style.background='#fff';
    await Promise.all(Array.from(doc.images).map(image=>image.complete?Promise.resolve():new Promise(done=>{image.onload=image.onerror=()=>done(null);})));
    const canvas=await html2canvas(doc.body,{scale:2,backgroundColor:'#ffffff',useCORS:true,logging:false,windowWidth:doc.body.scrollWidth});
    const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
    const width=180,pageHeight=277,pxPerMm=canvas.width/width,slice=Math.floor(pageHeight*pxPerMm);
    for(let top=0,page=0;top<canvas.height;top+=slice,page++){
      const part=document.createElement('canvas');part.width=canvas.width;part.height=Math.min(slice,canvas.height-top);
      part.getContext('2d')!.drawImage(canvas,0,top,canvas.width,part.height,0,0,canvas.width,part.height);
      if(page)pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg',0.92),'JPEG',15,10,width,part.height/pxPerMm);
    }
    pdf.save(fileName);
  } finally { frame.remove(); }
}
export function printStudentInformation(student:any) {
  const classroom=student.enrollments?.[0]?.classroom;const program=programFor(classroom);const parent=student.parent || {};const checked=(student.schoolItemsProvided || '').split(',');
  const fields: [string,unknown][] = [['Student name:',`${student.firstName} ${student.lastName}`],['Matricule',student.matricule],['Date of birth',new Date(student.dateOfBirth).toLocaleDateString('fr-SN')],['Date d’entrée dans l’établissement',student.schoolEntryDate ? new Date(student.schoolEntryDate).toLocaleDateString('fr-SN') : 'Non renseignée'],['Classe d’origine',student.originClass],['Classe actuelle',classroom?.name],['Halkha coranique',student.quranCircle],['Niveau du Coran',student.quranLevel],['Parent / guardian',`${parent.firstName || ''} ${parent.lastName || ''}`],['Phone',parent.phone],['Address',student.address || parent.address],['Emergency contact',student.emergencyContactName],['Emergency telephone',student.emergencyContactPhone]];
  const monthlyTotal=student.calculatedFees?.monthlyTuition ?? effectiveFees(student,classroom).monthlyTuition;
  const feeRows=(lines:any[]|undefined)=>(lines||[]).map((line:any)=>`<tr><td>${escapeHtml(line.label)}${line.included?'':' (option)'}</td><td style="text-align:right">${money(line.amount)}</td></tr>`).join('');
  const items=program.requiredItems;
  const rows=fields.map(([key,value])=>`<tr><th>${escapeHtml(t(key))}</th><td>${escapeHtml(value || '—')}</td></tr>`).join('');
  printSchoolDocument(t('Student information sheet'),`<section><table>${rows}</table></section><section><h3>${escapeHtml(t('School options and information'))}</h3><p>Transport : ${escapeHtml(transportTrips[student.transportZone] || 'Non')} · Goûter : ${student.eveningClasses?'Oui':'Non'} · Cantine : ${student.supplies?'Oui':'Non'} · Taekwondo : ${student.karate?'Oui':'Non'}${student.gender==='FEMALE' ? ` · Soins capillaires et tresses : ${student.hairCare?'Oui':'Non'}` : ''} · Boîte à pharmacie : ${student.pharmacyKit?'Oui':'Non'}</p><table><thead><tr><th>Mensualité</th><th style="text-align:right">Montant</th></tr></thead><tbody>${feeRows(student.calculatedFees?.monthlyLines)}<tr class="total"><td>Total mensualité</td><td style="text-align:right">${money(monthlyTotal)}</td></tr></tbody></table><p>${escapeHtml(t('Health information and allergies'))}: ${escapeHtml(student.healthNotes || '—')}</p></section><section><h3>${escapeHtml(t('Items already provided'))}</h3><ul>${items.map(item=>`<li>${checked.includes(item)?'☑':'☐'} ${escapeHtml(t(itemLabels[item]))}</li>`).join('')}</ul></section><div class="signatures"><span>${escapeHtml(t('Parent / payer signature'))}</span><span>Cachet et signature</span></div>`,student.enrollments?.[0]?.academicYear?.name || school.year);
}
export async function printSchoolInformation() {
  const grid=await loadFeeGrid().catch(()=>[] as FeeLine[]);
  const kinds:[FeeLine['kind'],string][]=[['REGISTRATION','Inscription'],['RENEWAL','Réinscription'],['MONTHLY','Frais mensuels']];
  const block=programs.map(p=>{
    const rows=kinds.map(([kind,label])=>{const lines=linesFor(grid,p.id,kind);if(!lines.length)return '';
      const boys=includedTotal(lines,'MALE'),girls=includedTotal(lines,'FEMALE');
      return `<h4>${escapeHtml(label)}</h4><table><tbody>${lines.map(l=>`<tr><td>${escapeHtml(l.label)}${l.mode==='OPTIONAL'?' (option)':''}${l.gender==='FEMALE'?' — filles':l.gender==='MALE'?' — garçons':''}</td><td style="text-align:right">${money(l.amount)}</td></tr>`).join('')}<tr class="total"><td>Total ${escapeHtml(label.toLowerCase())}${boys!==girls?' garçons / filles':''}</td><td style="text-align:right">${boys!==girls?`${money(boys)} / ${money(girls)}`:money(boys)}</td></tr></tbody></table>`;}).join('');
    return rows?`<section><h3>${escapeHtml(t(p.label))}</h3>${rows}</section>`:'';}).join('');
  printSchoolDocument(t('School information and fees'),`${block}<p class="muted">Transport : aller seul ou retour seul à moitié prix.</p><section><h3>${escapeHtml(t('Required items'))}</h3>${programs.map(p=>`<p><b>${escapeHtml(t(p.label))}</b> : ${p.requiredItems.map(i=>escapeHtml(t(itemLabels[i]))).join(', ')}</p>`).join('')}</section><section><h3>${escapeHtml(t('Important information'))}</h3><ul>${schoolNotes().map(n=>`<li>${escapeHtml(t(n))}</li>`).join('')}</ul></section>`);
}
export const schoolNotes=()=>['Les paiements sont exigibles du 1er au 5 de chaque mois.','Les frais généraux et les droits d’inscription ne sont pas remboursables.','L’achat des uniformes, des fournitures et de la tenue de sport est annuel et obligatoire.','L’enseignement associe la mémorisation du Saint Coran et l’enseignement franco-arabe.'];
export function printInvoice(invoice:any) {
  printFinancialDocument(invoice);
}
