import { jsPDF } from 'jspdf';
import { AutomatedReportPayload } from '../types/intelligence';

export function exportResearchReportPdf(report: AutomatedReportPayload): void {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 42;
  const contentWidth = pageWidth - margin * 2;
  let y = 44;

  const ensurePage = (needed = 40) => {
    if (y + needed > pageHeight - 46) {
      doc.addPage();
      y = 44;
    }
  };

  // Top banner
  doc.setFillColor(19, 23, 34);
  doc.rect(0, 0, pageWidth, 86, 'F');
  doc.setTextColor(41, 98, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`MAQSUD TRADING AI  ·  ${report.reportType} RESEARCH REPORT`, margin, 26);

  doc.setTextColor(240, 243, 250);
  doc.setFontSize(20);
  doc.text(`${report.symbol} — ${report.companyName}`, margin, 50);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(178, 181, 190);
  doc.text(
    `Generated: ${report.generatedAt}   |   Price: $${report.price.toFixed(2)}   |   Signal: ${report.signal} (${report.confidence}% · Grade ${report.grade})`,
    margin,
    70
  );

  y = 110;

  // Rating pill bar
  doc.setFillColor(238, 242, 248);
  doc.roundedRect(margin, y, contentWidth, 34, 4, 4, 'F');
  doc.setTextColor(30, 34, 45);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Rating: ${report.ratingLabel}`, margin + 12, y + 21);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Conviction: ${report.confidence}% (Grade ${report.grade})`, pageWidth - margin - 145, y + 21);
  y += 52;

  // Executive summary
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(19, 23, 34);
  doc.text('Executive Summary', margin, y);
  y += 15;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(55, 65, 81);
  const summaryLines = doc.splitTextToSize(report.executiveSummary, contentWidth);
  for (const line of summaryLines) {
    ensurePage(16);
    doc.text(line, margin, y);
    y += 14;
  }
  y += 10;

  // Sections
  for (const section of report.sections) {
    ensurePage(54);
    doc.setDrawColor(210, 216, 226);
    doc.line(margin, y, pageWidth - margin, y);
    y += 16;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(19, 23, 34);
    doc.text(section.title, margin, y);
    y += 16;

    if (section.metrics && section.metrics.length > 0) {
      const colCount = 3;
      const colW = contentWidth / colCount;
      for (let i = 0; i < section.metrics.length; i++) {
        const col = i % colCount;
        if (col === 0 && i > 0) y += 30;
        if (col === 0) ensurePage(34);
        const x = margin + col * colW;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(107, 114, 128);
        doc.text(section.metrics[i].label, x, y);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(17, 24, 39);
        doc.text(section.metrics[i].value, x, y + 13);
      }
      y += 32;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(55, 65, 81);
    for (const bullet of section.bullets) {
      const lines = doc.splitTextToSize(`• ${bullet}`, contentWidth - 8);
      for (const line of lines) {
        ensurePage(14);
        doc.text(line, margin + 4, y);
        y += 13;
      }
    }
    y += 10;
  }

  // Disclaimer footer
  ensurePage(36);
  doc.setDrawColor(210, 216, 226);
  doc.line(margin, y, pageWidth - margin, y);
  y += 14;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.setTextColor(120, 126, 138);
  const discLines = doc.splitTextToSize(report.disclaimer, contentWidth);
  for (const line of discLines) {
    ensurePage(12);
    doc.text(line, margin, y);
    y += 10;
  }

  const filename = `${report.symbol}_${report.reportType}_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(filename);
}
