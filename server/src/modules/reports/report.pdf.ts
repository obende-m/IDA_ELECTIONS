import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import type { Response } from 'express';
import { linkStatRows, type ParticipationReport, type AuditReport } from './report.service';
import { PLATFORM_NAME } from '../../lib/brand';

/**
 * Hand-drawn PDFs via PDFKit vector primitives — no Chromium/native-canvas dependency, no
 * charting library. "Charts" are simple filled rectangles scaled to a percentage, the same flat
 * bar visual already used across the web UI (see e.g. ResultsPage.tsx's candidate bars).
 */

const INK = '#1c1b1b'; // on-background
const GOLD = '#d4af37'; // primary-container
const SECONDARY = '#5e5e5e';
const RULE = '#d0c5af'; // outline-variant

const PAGE_MARGIN = 50;

function newDocument(res: Response, filename: string): PDFKit.PDFDocument {
  const doc = new PDFDocument({ size: 'A4', margin: PAGE_MARGIN, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);
  return doc;
}

// server/assets/logo-mark.png, resolved the same way from src/ (ts-node) and dist/ (compiled).
const LOGO_PATH = path.join(__dirname, '..', '..', '..', 'assets', 'logo-mark.png');
const LOGO_SIZE = 56;

function addHeader(doc: PDFKit.PDFDocument, reportTitle: string, electionTitle: string) {
  if (fs.existsSync(LOGO_PATH)) {
    doc.image(LOGO_PATH, doc.page.width - PAGE_MARGIN - LOGO_SIZE, PAGE_MARGIN - 4, { width: LOGO_SIZE, height: LOGO_SIZE });
  }
  doc
    .fillColor(INK)
    .font('Helvetica-Bold')
    .fontSize(9)
    .text(PLATFORM_NAME.toUpperCase(), PAGE_MARGIN, PAGE_MARGIN, { characterSpacing: 1 });
  doc
    .font('Helvetica-Bold')
    .fontSize(20)
    .text(reportTitle.toUpperCase(), PAGE_MARGIN, PAGE_MARGIN + 16);
  doc
    .fillColor(SECONDARY)
    .font('Helvetica')
    .fontSize(11)
    .text(electionTitle, PAGE_MARGIN, PAGE_MARGIN + 42, { width: doc.page.width - PAGE_MARGIN * 2 - LOGO_SIZE - 12, height: 14, ellipsis: true });
  doc
    .fillColor(SECONDARY)
    .fontSize(9)
    .text(`Generated ${new Date().toLocaleString()}`, PAGE_MARGIN, PAGE_MARGIN + 58);

  doc
    .moveTo(PAGE_MARGIN, PAGE_MARGIN + 78)
    .lineTo(doc.page.width - PAGE_MARGIN, PAGE_MARGIN + 78)
    .lineWidth(2)
    .strokeColor(GOLD)
    .stroke();

  doc.x = PAGE_MARGIN; // drawing the logo leaves the cursor at its x position; later text flows from the left margin
  doc.y = PAGE_MARGIN + 96;
}

function addFooters(doc: PDFKit.PDFDocument, electionTitle: string) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // the footer sits inside the margin; otherwise pdfkit pushes it onto a new page
    const bottom = doc.page.height - PAGE_MARGIN + 10;
    doc
      .fillColor(SECONDARY)
      .font('Helvetica')
      .fontSize(8)
      .text(`${PLATFORM_NAME} · ${electionTitle} · Official Electoral Committee record`, PAGE_MARGIN, bottom, {
        width: doc.page.width - PAGE_MARGIN * 2 - 70,
        height: 10,
        ellipsis: true,
      });
    doc.text(`Page ${i + 1} of ${range.count}`, doc.page.width - PAGE_MARGIN - 60, bottom, { width: 60, align: 'right' });
  }
}

function sectionTitle(doc: PDFKit.PDFDocument, text: string) {
  doc.moveDown(0.8);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(13).text(text.toUpperCase(), PAGE_MARGIN, doc.y);
  doc.moveDown(0.3);
}

function statRow(doc: PDFKit.PDFDocument, label: string, value: string) {
  const y = doc.y;
  doc.fillColor(SECONDARY).font('Helvetica').fontSize(10).text(label, PAGE_MARGIN, y, { continued: false, width: 220 });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(value, PAGE_MARGIN + 220, y);
  doc.x = PAGE_MARGIN;
  doc.moveDown(0.4);
}

function candidateBar(doc: PDFKit.PDFDocument, name: string, voteCount: number, pct: number, isWinner: boolean) {
  const barMaxWidth = doc.page.width - PAGE_MARGIN * 2;
  const y = doc.y;
  doc
    .fillColor(INK)
    .font(isWinner ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(10)
    .text(name, PAGE_MARGIN, y, { continued: false, width: barMaxWidth - 120 });
  doc.font('Helvetica-Bold').fontSize(10).text(`${voteCount.toLocaleString()} (${pct}%)`, doc.page.width - PAGE_MARGIN - 120, y, { width: 120, align: 'right' });
  doc.moveDown(0.25);
  const barY = doc.y;
  doc.rect(PAGE_MARGIN, barY, barMaxWidth, 8).fillColor('#eae7e7').fill();
  doc.rect(PAGE_MARGIN, barY, Math.max(2, (pct / 100) * barMaxWidth), 8).fillColor(isWinner ? GOLD : INK).fill();
  doc.y = barY + 18;
}

export function renderParticipationPdf(report: ParticipationReport, res: Response) {
  const doc = newDocument(res, 'participation-report.pdf');
  addHeader(doc, 'Participation Report', report.election.title);

  statRow(doc, 'Registered Voters', report.registeredVoters.toLocaleString());
  statRow(doc, 'Ballots Cast', report.ballotsCast.toLocaleString());
  statRow(doc, 'Abstained Voters', report.abstainedVoters.toLocaleString());
  statRow(doc, 'Turnout', `${report.turnoutPct}%`);

  sectionTitle(doc, 'Voting Links');
  for (const [label, value] of linkStatRows(report.links)) statRow(doc, label, typeof value === 'number' ? value.toLocaleString() : value);

  sectionTitle(doc, 'Hourly Voting Activity');
  if (report.timeline.length === 0) {
    doc.fillColor(SECONDARY).font('Helvetica-Oblique').fontSize(10).text('No voting activity recorded yet.');
  } else {
    const maxCount = Math.max(1, ...report.timeline.map((t) => t.ballotsCast));
    for (const point of report.timeline) {
      const label = new Date(point.hourBucket).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      candidateBar(doc, label, point.ballotsCast, Math.round((point.ballotsCast / maxCount) * 100), false);
    }
  }

  addFooters(doc, report.election.title);
  doc.end();
}

export function renderAuditPdf(report: AuditReport, res: Response) {
  const doc = newDocument(res, 'audit-report.pdf');
  addHeader(doc, 'Audit Report', report.electionTitle);

  if (report.entries.length === 0) {
    doc.fillColor(SECONDARY).font('Helvetica-Oblique').fontSize(10).text('No audit entries in this range.');
  }
  for (const entry of report.entries) {
    const y = doc.y;
    doc.fillColor(SECONDARY).font('Helvetica').fontSize(8).text(new Date(entry.timestamp).toLocaleString(), PAGE_MARGIN, y, { width: 140 });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(entry.action, PAGE_MARGIN + 140, y, { width: 180 });
    doc
      .fillColor(SECONDARY)
      .font('Helvetica')
      .fontSize(8)
      .text(entry.actorName ?? (entry.actorRole === 'VOTER' ? 'Voter (identity protected)' : '—'), PAGE_MARGIN + 320, y, { width: 150 });
    doc.moveDown(0.6);
  }

  addFooters(doc, report.electionTitle);
  doc.end();
}
