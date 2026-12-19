import ExcelJS from 'exceljs';
import { candidateResultLabel, declarationLine, linkStatRows, rulesRows, type ElectionSummaryReport, type PositionResultsReport, type ParticipationReport, type AuditReport } from './report.service';
import { PLATFORM_NAME } from '../../lib/brand';

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1C1B1B' } };
const HEADER_FONT: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FFFFFFFF' } };

function styleHeaderRow(row: ExcelJS.Row) {
  row.eachCell((cell) => {
    cell.font = HEADER_FONT;
    cell.fill = HEADER_FILL;
  });
}

/** Puts "Ballotorg · <election>" on the first row of every sheet, so a sheet still says what it is when copied or printed alone. */
async function toBuffer(workbook: ExcelJS.Workbook, electionTitle: string): Promise<Buffer> {
  workbook.creator = PLATFORM_NAME;
  workbook.title = electionTitle;
  for (const sheet of workbook.worksheets) {
    sheet.insertRow(1, [`${PLATFORM_NAME} · ${electionTitle}`]).font = { bold: true, size: 13 };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addStatsSheet(workbook: ExcelJS.Workbook, name: string, stats: [string, string | number][]) {
  const sheet = workbook.addWorksheet(name);
  sheet.columns = [{ header: 'Metric', key: 'metric', width: 30 }, { header: 'Value', key: 'value', width: 30 }];
  styleHeaderRow(sheet.getRow(1));
  for (const [metric, value] of stats) sheet.addRow({ metric, value });
}

function addPositionSheet(workbook: ExcelJS.Workbook, position: PositionResultsReport['positions'][number]) {
  const sheet = workbook.addWorksheet(position.title.slice(0, 31));
  if (position.candidates.some((c) => c.approval)) {
    addApprovalRows(sheet, position);
    return;
  }
  sheet.columns = [
    { header: 'Candidate', key: 'name', width: 32 },
    { header: 'Votes', key: 'voteCount', width: 12 },
    { header: 'Percentage', key: 'pct', width: 14 },
    { header: 'Result', key: 'result', width: 16 },
  ];
  styleHeaderRow(sheet.getRow(1));
  for (const candidate of position.candidates) {
    sheet.addRow({
      name: candidate.name,
      voteCount: candidate.voteCount,
      pct: `${candidate.pct}%`,
      result: candidateResultLabel(position, candidate),
    });
  }
  sheet.addRow({});
  sheet.addRow({ name: 'Abstentions', voteCount: position.abstentions });
}

/** Yes / No / Abstain breakdown, with the committee's declaration underneath. */
function addApprovalRows(sheet: ExcelJS.Worksheet, position: PositionResultsReport['positions'][number]) {
  sheet.columns = [
    { header: 'Candidate', key: 'name', width: 32 },
    { header: 'Yes', key: 'yes', width: 10 },
    { header: 'No', key: 'no', width: 10 },
    { header: 'Abstain', key: 'abstain', width: 10 },
    { header: 'Votes counted', key: 'counted', width: 15 },
    { header: 'Yes votes needed', key: 'required', width: 18 },
    { header: 'Yes %', key: 'pct', width: 10 },
    { header: 'Result', key: 'result', width: 24 },
  ];
  styleHeaderRow(sheet.getRow(1));
  for (const c of position.candidates) {
    sheet.addRow({
      name: c.name,
      yes: c.approval?.yes ?? 0,
      no: c.approval?.no ?? 0,
      abstain: c.approval?.abstain ?? 0,
      counted: c.approval?.counted ?? 0,
      required: c.approval?.required ?? '',
      pct: `${c.pct}%`,
      result: candidateResultLabel(position, c),
    });
  }
  sheet.addRow({});
  sheet.addRow({ name: 'Seats', yes: position.maxSelections });
  sheet.addRow({ name: declarationLine(position) });
}

export async function renderElectionSummaryExcel(report: ElectionSummaryReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  addStatsSheet(workbook, 'Summary', [
    ['Election', report.analytics.election.title],
    ['Status', report.analytics.election.status],
    ...rulesRows(report.analytics.rules),
    ['Duration', report.durationLabel],
    ['Registered Voters', report.analytics.registeredVoters],
    ['Ballots Cast', report.analytics.ballotsCast],
    ['Abstained Voters', report.analytics.abstainedVoters],
    ['Turnout %', report.analytics.turnoutPct],
    ...linkStatRows(report.analytics.links),
    ['Certification', report.certificationLabel ?? 'Not yet certified'],
  ]);
  for (const position of report.analytics.positions) addPositionSheet(workbook, position);
  return toBuffer(workbook, report.analytics.election.title);
}

export async function renderPositionResultsExcel(report: PositionResultsReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  for (const position of report.positions) addPositionSheet(workbook, position);
  return toBuffer(workbook, report.election.title);
}

export async function renderParticipationExcel(report: ParticipationReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  addStatsSheet(workbook, 'Participation', [
    ['Election', report.election.title],
    ['Registered Voters', report.registeredVoters],
    ['Ballots Cast', report.ballotsCast],
    ['Abstained Voters', report.abstainedVoters],
    ['Turnout %', report.turnoutPct],
    ...linkStatRows(report.links),
  ]);
  const sheet = workbook.addWorksheet('Hourly Timeline');
  sheet.columns = [
    { header: 'Hour', key: 'hour', width: 24 },
    { header: 'Ballots Cast', key: 'ballotsCast', width: 16 },
    { header: 'Cumulative', key: 'cumulative', width: 16 },
    { header: 'Cumulative Turnout %', key: 'turnout', width: 20 },
  ];
  styleHeaderRow(sheet.getRow(1));
  for (const point of report.timeline) {
    sheet.addRow({
      hour: new Date(point.hourBucket).toLocaleString(),
      ballotsCast: point.ballotsCast,
      cumulative: point.cumulativeBallotsCast,
      turnout: point.cumulativeTurnoutPct,
    });
  }
  return toBuffer(workbook, report.election.title);
}

export async function renderAuditExcel(report: AuditReport): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Audit Trail');
  sheet.columns = [
    { header: 'Timestamp', key: 'timestamp', width: 22 },
    { header: 'Action', key: 'action', width: 28 },
    { header: 'Actor', key: 'actorName', width: 24 },
    { header: 'Actor Role', key: 'actorRole', width: 16 },
    { header: 'Target Type', key: 'targetType', width: 16 },
  ];
  styleHeaderRow(sheet.getRow(1));
  for (const entry of report.entries) {
    sheet.addRow({
      timestamp: new Date(entry.timestamp).toLocaleString(),
      action: entry.action,
      actorName: entry.actorName ?? (entry.actorRole === 'VOTER' ? 'Voter (identity protected)' : '—'),
      actorRole: entry.actorRole ?? '—',
      targetType: entry.targetType ?? '—',
    });
  }
  return toBuffer(workbook, report.electionTitle);
}
