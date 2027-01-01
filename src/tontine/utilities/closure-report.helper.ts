import * as PDFDocument from 'pdfkit';
import { Deposit } from '../entities/deposit.entity';
import { PotDistribution } from '../entities/pot-distribution.entity';
import { StatusDeposit } from '../enum/status-deposit';
import { ClosureSnapshot, MemberClosureShare } from '../types/closure-snapshot';
import { fundOf, roundToCents } from './fund.helper';

export interface ClosureReportInput {
  tontineTitle: string;
  closedAt: Date;
  closedBy: string;
  openingBalance: number;
  deposits: Deposit[];
  distributions: PotDistribution[];
  snapshot: ClosureSnapshot;
}

type Row = [label: string, value: string];

export interface ClosureReport {
  title: string;
  tontineTitle: string;
  /** Dates et auteur de la clôture. */
  facts: Row[];
  /** Du solde de départ au solde final : les montants s'additionnent. */
  balance: Row[];
  finalBalance: Row;
  members: { header: string[]; rows: string[][] };
  notes: string[];
}

const SYMBOLS: Record<string, string> = { EUR: '€', USD: '$' };

/** Espaces ordinaires : les espaces fines manquent dans la police du PDF. */
const formatNumber = (value: number, digits: number) =>
  new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: 2,
  })
    .format(value)
    .replace(/[\u202f\u00a0]/g, ' ');

const formatAmount = (value: number, currency: string) =>
  `${formatNumber(value, currency === 'FCFA' ? 0 : 2)} ${SYMBOLS[currency] ?? currency}`;

/** Le serveur est en UTC ; les membres sont à l'heure de Paris ou de Douala. */
const formatDate = (date: Date) =>
  new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  }).format(new Date(date));

const sum = (values: number[]) =>
  roundToCents(values.reduce((acc, value) => acc + value, 0));

const memberName = (share: MemberClosureShare) =>
  [share.firstname, share.lastname].filter(Boolean).join(' ').trim() ||
  `Membre ${share.memberId}`;

export function buildClosureReport(input: ClosureReportInput): ClosureReport {
  const { snapshot, deposits, distributions, closedAt } = input;
  const amount = (value: number) => formatAmount(value, snapshot.currency);

  const approved = deposits.filter((d) => d.status === StatusDeposit.APPROVED);
  const pending = deposits.filter((d) => d.status === StatusDeposit.PENDING);
  const paid = sum(approved.map((d) => d.amount));
  const fund = sum(approved.map((d) => fundOf(d)));
  const pots = sum(distributions.map((d) => d.amount));
  const opening = input.openingBalance ?? 0;
  const final = snapshot.remainingBalance;
  const other = roundToCents(final - (opening + paid - pots));

  const facts: Row[] = [];
  if (approved.length) {
    const first = Math.min(...approved.map((d) => +new Date(d.creationDate)));
    facts.push(['Premier versement', formatDate(new Date(first))]);
  }
  facts.push(
    ['Clôturée le', formatDate(closedAt)],
    ['Clôturée par', input.closedBy],
    ['Membres', String(snapshot.memberShares.length)],
  );

  const balance: Row[] = [];
  if (opening > 0) {
    balance.push(['Solde de départ', amount(opening)]);
  } else if (opening < 0) {
    // Des sorties d'avant le suivi dans l'app, nettes du solde reporté.
    balance.push(["Solde de départ et sorties hors de l'app", amount(opening)]);
  }
  balance.push(['Versements validés', amount(paid)]);
  if (pots) {
    balance.push([`Pots remis (${distributions.length})`, amount(-pots)]);
  }
  if (other) {
    balance.push(['Autres mouvements', amount(other)]);
  }

  const bySeniority = snapshot.memberShares.some(
    (share) => share.seniorityYears != null,
  );
  const shares = [...snapshot.memberShares].sort(
    (a, b) => b.shareAmount - a.shareAmount,
  );
  const gains = sum(shares.map((share) => share.gainAmount ?? 0));
  const isLoss = gains < 0;
  const percent = (share: MemberClosureShare) =>
    `${formatNumber(share.sharePercent, 2)} %`;
  const members = bySeniority
    ? {
        header: [
          'Membre',
          'Versé',
          'Son argent',
          'Années',
          isLoss ? 'Part des pertes' : 'Part des gains',
          isLoss ? 'Perte' : 'Gain',
          'Lui revient',
        ],
        rows: shares.map((share) => [
          memberName(share),
          amount(share.totalDeposits),
          amount(share.capital ?? 0),
          String(share.seniorityYears ?? 1),
          percent(share),
          amount(share.gainAmount ?? 0),
          amount(share.shareAmount),
        ]),
      }
    : {
        header: ['Membre', 'Versé', 'Part', 'Lui revient'],
        rows: shares.map((share) => [
          memberName(share),
          amount(share.totalDeposits),
          percent(share),
          amount(share.shareAmount),
        ]),
      };

  const notes: string[] = [];
  if (fund) {
    notes.push(`Dont fonds dans les versements : ${amount(fund)}.`);
  }
  const fromOthers = roundToCents(
    paid - sum(shares.map((share) => share.totalDeposits)),
  );
  if (fromOthers) {
    notes.push(`Dont versements d'anciens membres : ${amount(fromOthers)}.`);
  }
  if (pending.length) {
    notes.push(
      `Versements en attente, non comptés : ${pending.length}, soit ${amount(sum(pending.map((d) => d.amount)))}.`,
    );
  }
  if (bySeniority && gains) {
    notes.push(
      `${isLoss ? 'Perte totale à partager' : 'Gain total à partager'} : ${amount(Math.abs(gains))}.`,
    );
  }
  notes.push(
    bySeniority
      ? `Chacun récupère son argent, ${isLoss ? 'moins sa part des pertes' : 'plus sa part des gains'}. Cette part dépend de son argent multiplié par ses années d'ancienneté.`
      : 'Le solde est partagé selon ce que chacun a versé.',
  );

  return {
    title: 'Rapport de clôture',
    tontineTitle: input.tontineTitle,
    facts,
    balance,
    finalBalance: ['Solde à la clôture', amount(final)],
    members,
    notes,
  };
}

/** Version lisible dans l'app, sur un écran étroit. */
export function closureReportText(report: ClosureReport): string {
  const line = ([label, value]: Row) => `${label} : ${value}`;
  const { header, rows } = report.members;
  return [
    report.tontineTitle,
    report.facts.map(line).join('\n'),
    ['CAISSE', ...[...report.balance, report.finalBalance].map(line)].join(
      '\n',
    ),
    'PAR MEMBRE',
    ...rows.map((row) =>
      [
        row[0],
        ...row.slice(1).map((value, i) => `• ${header[i + 1]} : ${value}`),
      ].join('\n'),
    ),
    report.notes.join('\n'),
  ].join('\n\n');
}

const GREEN = '#1B5E4B';
const TEXT = '#2D3748';
const MUTED = '#5F6B7A';
const BORDER = '#D5DBE1';

export function closureReportPdf(report: ClosureReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: { Title: `${report.title} - ${report.tontineTitle}` },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom;

    const rowsOf = (rows: Row[]) => {
      for (const [label, value] of rows) {
        const y = doc.y;
        doc.fillColor(MUTED).text(label, left, y, { width: width * 0.6 });
        const next = doc.y;
        doc.fillColor(TEXT).text(value, left + width * 0.6, y, {
          width: width * 0.4,
          align: 'right',
        });
        doc.y = Math.max(next, doc.y) + 5;
      }
    };
    const heading = (text: string) => {
      doc.moveDown(1);
      doc.font('Helvetica-Bold').fontSize(13).fillColor(GREEN);
      doc.text(text, left, doc.y, { width });
      doc.moveDown(0.5);
      doc.font('Helvetica').fontSize(10.5);
    };

    doc.font('Helvetica-Bold').fontSize(20).fillColor(GREEN);
    doc.text(report.title, left, doc.y, { width });
    doc.fontSize(14).fillColor(TEXT).text(report.tontineTitle, { width });
    doc.moveDown(0.8);
    doc.font('Helvetica').fontSize(10.5);
    rowsOf(report.facts);

    heading('Caisse');
    rowsOf(report.balance);
    doc.font('Helvetica-Bold').fontSize(12);
    rowsOf([report.finalBalance]);

    heading('Par membre');
    const { header, rows } = report.members;
    const nameWidth = width * (header.length > 4 ? 0.22 : 0.4);
    const cellWidth = (width - nameWidth) / (header.length - 1);
    const tableRow = (cells: string[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      const cell = (i: number) => (i === 0 ? nameWidth : cellWidth) - 6;
      const height = Math.max(
        ...cells.map((text, i) => doc.heightOfString(text, { width: cell(i) })),
      );
      if (doc.y + height + 10 > bottom()) {
        doc.addPage();
        if (!bold) tableRow(header, true);
      }
      const y = doc.y + 5;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      doc.fillColor(bold ? MUTED : TEXT);
      cells.forEach((text, i) => {
        const x = i === 0 ? left : left + nameWidth + (i - 1) * cellWidth + 6;
        doc.text(text, x, y, {
          width: cell(i),
          align: i === 0 ? 'left' : 'right',
        });
      });
      doc.y = y + height + 5;
      doc
        .moveTo(left, doc.y)
        .lineTo(left + width, doc.y)
        .lineWidth(0.5)
        .strokeColor(BORDER)
        .stroke();
    };
    tableRow(header, true);
    rows.forEach((row) => tableRow(row, false));

    doc.moveDown(1.2);
    doc.font('Helvetica').fontSize(9.5).fillColor(MUTED);
    report.notes.forEach((note) => {
      doc.text(note, left, doc.y, { width });
      doc.moveDown(0.4);
    });
    doc.end();
  });
}
