import * as PDFDocument from 'pdfkit';
import { OpeningHistoryDto } from '../dto/opening-history.dto';
import { Deposit } from '../entities/deposit.entity';
import { PotDistribution } from '../entities/pot-distribution.entity';
import { StatusDeposit } from '../enum/status-deposit';
import { ClosureSnapshot, MemberClosureShare } from '../types/closure-snapshot';
import { PartOrder } from '../entities/part-order.entity';
import { fundOf, isContribution, periodKey, roundToCents } from './fund.helper';

export interface ClosureReportInput {
  tontineTitle: string;
  closedAt: Date;
  closedBy: string;
  openingBalance: number;
  /** Retraits d'avant le départ : pour mémoire, déjà hors du solde. */
  history?: OpeningHistoryDto | null;
  deposits: Deposit[];
  /** Avec leur bénéficiaire. */
  distributions: PotDistribution[];
  partOrders: PartOrder[];
  loopPeriod: LoopPeriod;
  snapshot: ClosureSnapshot;
  /** Le bureau a confirmé les pots retrouvés : rien à signaler au lecteur. */
  potsConfirmed?: boolean;
  /** Date de correction d'un rapport déjà enregistré. */
  correctedAt?: Date;
  /** Le reste du départ est partagé selon le départ, sans l'ancienneté. */
  sharedByOpening?: boolean;
}

type LoopPeriod = Parameters<typeof periodKey>[1];
type Row = [label: string, value: string];

interface Table {
  header: string[];
  rows: string[][];
  total?: string[];
}

export interface ClosureReport {
  title: string;
  tontineTitle: string;
  /** Dates et auteur de la clôture. */
  facts: Row[];
  /** Du total d'avant les retraits au solde de départ, si le bureau l'a noté. */
  history: Row[];
  /** Du solde de départ au solde final : les montants s'additionnent. */
  balance: Row[];
  finalBalance: Row;
  pots: Table;
  members: Table;
  notes: string[];
}

const SYMBOLS: Record<string, string> = { EUR: '€', USD: '$' };

/** Espaces ordinaires : les espaces fines manquent dans la police du PDF. */
const formatNumber = (value: number, digits: number) =>
  new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: 2,
  })
    // `|| 0` : jamais « -0,00 ».
    .format(value || 0)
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

const fullName = (
  person: { firstname?: string; lastname?: string } | null | undefined,
  id?: number,
) =>
  [person?.firstname, person?.lastname].filter(Boolean).join(' ').trim() ||
  (id ? `Membre ${id}` : 'Membre');

/** « Retrait de Dia », « Retrait d’Éli ». */
const withdrawalLabel = (name: string) =>
  `Retrait ${/^[aeiouyàâéèêëîïôöûü]/i.test(name) ? "d'" : 'de '}${name}`;

/** Les périodes sont enregistrées en UTC, sans heure. */
const formatPeriod = (date: Date, loopPeriod: LoopPeriod) =>
  new Intl.DateTimeFormat('fr-FR', {
    ...(loopPeriod === 'MONTHLY'
      ? { month: 'long', year: 'numeric' }
      : { day: '2-digit', month: '2-digit', year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(date));

/** « janv. », ou « janv. 2027 » si la tontine dure plus d'une année. */
const shortPeriod = (date: Date, loopPeriod: LoopPeriod, withYear: boolean) =>
  new Intl.DateTimeFormat('fr-FR', {
    ...(loopPeriod === 'MONTHLY'
      ? { month: 'short' }
      : { day: '2-digit', month: '2-digit' }),
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(new Date(date));

/** Solde d'une année passée, saisi comme un versement (« Report solde 2025 »). */
const isCarryOver = (deposit: Deposit) =>
  /^\s*report\b/i.test(deposit.reasons ?? '');

interface Pot {
  period: Date;
  recipientId?: number;
  name: string;
  amount: number;
  recorded: boolean;
}

/**
 * Pots remis avant que l'app ne les note : un solde de départ négatif les a
 * déjà retirés de la caisse. Ils sont retrouvés par l'ordre de passage et les
 * cotisations de la période, dans la limite de ce qui a été retiré.
 */
function unrecordedPots(input: ClosureReportInput): Pot[] {
  const { partOrders, distributions, deposits, loopPeriod } = input;
  const key = (date: Date) => periodKey(date, loopPeriod);
  let left = -(input.openingBalance ?? 0);
  const pots: Pot[] = [];
  const orders = [...partOrders].sort(
    (a, b) => +new Date(a.period) - +new Date(b.period) || a.order - b.order,
  );
  for (const order of orders) {
    const period = key(order.period);
    const recipientId = order.member?.id ?? order.memberId;
    if (
      distributions.some(
        (d) => d.recipient?.id === recipientId && key(d.period) === period,
      )
    ) {
      continue;
    }
    const collected = sum(
      deposits
        .filter(
          (d) =>
            d.status === StatusDeposit.APPROVED &&
            isContribution(d) &&
            key(d.creationDate) === period,
        )
        .map((d) => d.amount - fundOf(d)),
    );
    const sharing = orders.filter((o) => key(o.period) === period).length;
    const amount = roundToCents(collected / sharing);
    if (amount <= 0) continue;
    if (amount > left) break;
    left = roundToCents(left - amount);
    pots.push({
      period: order.period,
      recipientId,
      name: fullName(order.member, recipientId),
      amount,
      recorded: input.potsConfirmed ?? false,
    });
  }
  return pots;
}

export function buildClosureReport(input: ClosureReportInput): ClosureReport {
  const { snapshot, deposits, distributions, closedAt } = input;
  const amount = (value: number) => formatAmount(value, snapshot.currency);

  const approved = deposits.filter((d) => d.status === StatusDeposit.APPROVED);
  const pending = deposits.filter((d) => d.status === StatusDeposit.PENDING);
  const payments = approved.filter((d) => !isCarryOver(d));
  const carryOver = sum(approved.filter(isCarryOver).map((d) => d.amount));
  const paid = sum(payments.map((d) => d.amount));
  const fund = sum(approved.map((d) => fundOf(d)));
  const estimated = unrecordedPots(input);
  const pots = [
    ...estimated,
    ...distributions.map((d) => ({
      period: d.period,
      recipientId: d.recipient?.id,
      name: fullName(d.recipient, d.recipient?.id),
      amount: d.amount,
      recorded: true,
    })),
  ].sort((a, b) => +new Date(a.period) - +new Date(b.period));
  const potsTotal = sum(pots.map((pot) => pot.amount));
  // Les pots retrouvés sont affichés à part : ne pas les retirer deux fois.
  const opening = sum([
    input.openingBalance ?? 0,
    carryOver,
    ...estimated.map((pot) => pot.amount),
  ]);
  const final = snapshot.remainingBalance;
  const other = roundToCents(final - (opening + paid - potsTotal));

  const facts: Row[] = [];
  if (payments.length) {
    const first = Math.min(...payments.map((d) => +new Date(d.creationDate)));
    facts.push(['Premier versement', formatDate(new Date(first))]);
  }
  facts.push(
    ['Clôturée le', formatDate(closedAt)],
    ['Clôturée par', input.closedBy],
    ['Membres', String(snapshot.memberShares.length)],
  );
  if (input.correctedAt) {
    facts.push(['Rapport corrigé le', formatDate(input.correctedAt)]);
  }

  const balance: Row[] = [];
  if (opening > 0) {
    balance.push(['Solde de départ', amount(opening)]);
  } else if (opening < 0) {
    // Des sorties d'avant le suivi dans l'app que rien ne permet de détailler.
    balance.push(["Solde de départ et sorties hors de l'app", amount(opening)]);
  }
  if (fund) {
    balance.push(
      ['Versements validés, hors fonds', amount(roundToCents(paid - fund))],
      ['Fonds', amount(fund)],
    );
  } else {
    balance.push(['Versements validés', amount(paid)]);
  }
  if (pots.length) {
    balance.push([`Pots remis (${pots.length})`, amount(-potsTotal)]);
  }
  if (other) {
    balance.push(['Autres mouvements', amount(other)]);
  }

  const history: Row[] = [];
  let noted = opening;
  if (input.history) {
    const { total, withdrawals } = input.history;
    noted = sum([total, ...withdrawals.map((w) => -w.amount)]);
    history.push(
      ['Total avant les retraits', amount(total)],
      ...withdrawals.map((w): Row => [
        withdrawalLabel(w.name),
        amount(-w.amount),
      ]),
      ['Départ', amount(noted)],
    );
  }

  const bySeniority = snapshot.memberShares.some(
    (share) => share.seniorityYears != null,
  );
  const shares = [...snapshot.memberShares].sort(
    (a, b) => b.shareAmount - a.shareAmount,
  );
  const gains = sum(shares.map((share) => share.gainAmount ?? 0));
  const isLoss = gains < 0;
  const capital = sum(shares.map((share) => share.capital ?? 0));
  // Argent des membres au départ : le fonds est venu après.
  const isMember = (d: Deposit) =>
    shares.some((share) => share.memberId === d.author?.id);
  const startCapital = roundToCents(
    capital - sum(approved.filter(isMember).map((d) => fundOf(d))),
  );
  const fundBy = (share: MemberClosureShare) =>
    sum(
      approved
        .filter((d) => d.author?.id === share.memberId)
        .map((d) => fundOf(d)),
    );
  // Tout l'écart date d'avant le départ : rien n'a été gagné ni perdu depuis.
  const isAdjustment =
    !!input.history && roundToCents(noted - startCapital) === gains;
  const shareLabel = isAdjustment
    ? "Part de l'ajustement"
    : isLoss
      ? 'Part des pertes'
      : 'Part des gains';
  const gainLabel = isAdjustment ? 'Ajustement' : isLoss ? 'Perte' : 'Gain';
  // Les soldes reportés sont déjà dans le solde de départ.
  const paidBy = (share: MemberClosureShare) =>
    sum(
      payments
        .filter((d) => d.author?.id === share.memberId)
        .map((d) => d.amount),
    );
  const percent = (share: MemberClosureShare) =>
    `${formatNumber(share.sharePercent, 2)} %`;
  const nothingToShare =
    bySeniority && shares.every((share) => !share.gainAmount);
  const startOf = (share: MemberClosureShare) =>
    roundToCents((share.capital ?? 0) - fundBy(share));
  const potsOf = (share: MemberClosureShare) =>
    sum(
      pots
        .filter((pot) => pot.recipientId === share.memberId)
        .map((pot) => pot.amount),
    );
  // Chaque ligne s'additionne : départ + versé - pots reçus + reste partagé.
  const gainOf = (share: MemberClosureShare) => share.gainAmount ?? 0;
  const addsUp =
    (nothingToShare || (bySeniority && isAdjustment)) &&
    shares.every(
      (share) =>
        sum([startOf(share), paidBy(share), -potsOf(share), gainOf(share)]) ===
        share.shareAmount,
    );
  // Un seul tableau : les pots passent dans la ligne de leur bénéficiaire.
  const mergePots = addsUp && sum(shares.map(potsOf)) === potsTotal;
  const severalYears =
    new Set(pots.map((pot) => new Date(pot.period).getUTCFullYear())).size > 1;
  const potsCell = (share: MemberClosureShare) => {
    const periods = pots
      .filter((pot) => mergePots && pot.recipientId === share.memberId)
      .map(
        (pot) =>
          shortPeriod(pot.period, input.loopPeriod, severalYears) +
          (pot.recorded ? '' : ' *'),
      );
    return [amount(-potsOf(share)), periods.join(', ')]
      .filter(Boolean)
      .join('\n');
  };
  const amounts: Table = addsUp
    ? {
        header: [
          'Membre',
          'Au départ',
          'Versé',
          'Pots reçus',
          ...(gains ? [isLoss ? 'Ajustement' : 'Reste partagé'] : []),
          'Lui revient',
        ],
        rows: shares.map((share) => [
          fullName(share, share.memberId),
          amount(startOf(share)),
          amount(paidBy(share)),
          potsCell(share),
          ...(gains ? [amount(gainOf(share))] : []),
          amount(share.shareAmount),
        ]),
        total: [
          'Total',
          amount(sum(shares.map(startOf))),
          amount(sum(shares.map(paidBy))),
          amount(-sum(shares.map(potsOf))),
          ...(gains ? [amount(gains)] : []),
          amount(sum(shares.map((share) => share.shareAmount))),
        ],
      }
    : nothingToShare
      ? {
          header: [
            'Membre',
            'Versé',
            'Au départ',
            'Fonds versé',
            'Lui revient',
          ],
          rows: shares.map((share) => [
            fullName(share, share.memberId),
            amount(paidBy(share)),
            amount(startOf(share)),
            amount(fundBy(share)),
            amount(share.shareAmount),
          ]),
        }
      : bySeniority
        ? {
            header: [
              'Membre',
              'Versé',
              'Son argent',
              'Années',
              shareLabel,
              gainLabel,
              'Lui revient',
            ],
            rows: shares.map((share) => [
              fullName(share, share.memberId),
              amount(paidBy(share)),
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
              fullName(share, share.memberId),
              amount(paidBy(share)),
              percent(share),
              amount(share.shareAmount),
            ]),
          };

  // Une place dans l'ordre de passage = une part.
  const partsOf = (share: MemberClosureShare) =>
    input.partOrders.filter(
      (order) => (order.member?.id ?? order.memberId) === share.memberId,
    ).length;
  // Colonnes placées juste après le nom : titre, valeur, total.
  const extra: [string, (share: MemberClosureShare) => string, string][] = [];
  if (input.partOrders.length) {
    extra.push([
      'Parts',
      (share) => String(partsOf(share)),
      String(sum(shares.map(partsOf))),
    ]);
  }
  if ((nothingToShare || addsUp) && !input.sharedByOpening) {
    extra.push([
      'Ancienneté',
      ({ seniorityYears: years = 1 }) => `${years} an${years > 1 ? 's' : ''}`,
      '',
    ]);
  }
  const withExtra = (row: string[], cells: string[]) => [
    row[0],
    ...cells,
    ...row.slice(1),
  ];
  const members: Table = {
    header: withExtra(
      amounts.header,
      extra.map(([title]) => title),
    ),
    rows: amounts.rows.map((row, i) =>
      withExtra(
        row,
        extra.map(([, value]) => value(shares[i])),
      ),
    ),
    total:
      amounts.total &&
      withExtra(
        amounts.total,
        extra.map(([, , total]) => total),
      ),
  };

  const notes: string[] = [];
  if (noted !== opening) {
    notes.push(
      `Le départ noté (${amount(noted)}) ne correspond pas au solde de départ de la caisse (${amount(opening)}).`,
    );
  }
  if (estimated.length && !input.potsConfirmed) {
    notes.push(
      "* Remis avant le suivi des pots dans l'app : bénéficiaire d'après l'ordre de passage, montant d'après les cotisations de la période.",
    );
  }
  const fromOthers = roundToCents(paid - sum(shares.map(paidBy)));
  if (fromOthers) {
    notes.push(`Dont versements d'anciens membres : ${amount(fromOthers)}.`);
  }
  if (pending.length) {
    notes.push(
      `Versements en attente, non comptés : ${pending.length}, soit ${amount(sum(pending.map((d) => d.amount)))}.`,
    );
  }
  if (bySeniority && gains) {
    const gap = amount(Math.abs(gains));
    if (isAdjustment && !isLoss) {
      notes.push(
        input.sharedByOpening
          ? 'Le reste de la caisse est partagé selon ce que chacun avait au départ.'
          : `Reste partagé : sur les ${amount(noted)} du départ, ${amount(startCapital)} appartiennent aux membres. Les ${gap} restants sont répartis entre eux selon leur argent (départ et fonds) multiplié par leur ancienneté.`,
      );
    } else if (isAdjustment) {
      notes.push(
        `Ajustement des retraits d'avant le départ : ${amount(gains)}. Après ces retraits, il restait ${amount(noted)} en caisse, pour ${amount(startCapital)} appartenant aux membres. Cet écart est réparti entre eux.`,
      );
    } else {
      // L'app connaît l'écart, pas sa raison : ne pas l'inventer.
      notes.push(
        `${isLoss ? 'Perte totale à partager' : 'Gain total à partager'} : ${gap}.`,
        isLoss
          ? `D'où vient la perte : l'argent des membres fait ${amount(capital)} au total, mais la caisse ne contient que ${amount(final)}. Les ${gap} manquants ont quitté la caisse sans être retirés de l'argent d'un membre, par exemple quand une personne partie a repris plus que ce qui lui revenait.`
          : `D'où vient le gain : l'argent des membres fait ${amount(capital)} au total, et la caisse contient ${amount(final)}. Les ${gap} en plus n'appartiennent à personne en particulier, par exemple des sanctions ou des intérêts.`,
      );
    }
  }
  if (addsUp) {
    notes.push(
      `Chacun récupère ce qu'il avait au départ, plus ses versements${fund ? ' (cotisations et fonds)' : ''}, moins les pots qu'il a reçus${gains ? `, ${isLoss ? "avec sa part de l'ajustement" : 'plus sa part du reste'}` : ''}.`,
    );
  } else if (nothingToShare) {
    notes.push(
      "Chacun récupère son argent : ce qu'il avait au départ, plus le fonds qu'il a versé.",
    );
  } else if (bySeniority) {
    const part = isAdjustment
      ? "corrigé de sa part de l'ajustement"
      : isLoss
        ? 'moins sa part des pertes'
        : 'plus sa part des gains';
    notes.push(
      `Chacun récupère son argent, ${part}. Cette part dépend de son argent multiplié par ses années d'ancienneté.`,
    );
  } else {
    notes.push(
      `Le solde est partagé selon ce que chacun a versé${carryOver ? ', soldes reportés compris' : ''}.`,
    );
  }

  return {
    title: 'Rapport de clôture',
    tontineTitle: input.tontineTitle,
    facts,
    history,
    balance,
    finalBalance: ['Solde à la clôture', amount(final)],
    pots: {
      header: [
        input.loopPeriod === 'MONTHLY' ? 'Mois' : 'Période',
        'Remis à',
        'Montant',
      ],
      rows: (mergePots ? [] : pots).map((pot) => [
        formatPeriod(pot.period, input.loopPeriod),
        pot.name + (pot.recorded ? '' : ' *'),
        amount(pot.amount),
      ]),
    },
    members,
    notes,
  };
}

/** Version lisible dans l'app, sur un écran étroit. */
export function closureReportText(report: ClosureReport): string {
  const line = ([label, value]: Row) => `${label} : ${value}`;
  const { header, total } = report.members;
  const rows = [...report.members.rows, ...(total ? [total] : [])];
  return [
    report.tontineTitle,
    report.facts.map(line).join('\n'),
    ...(report.history.length
      ? [['AVANT LE DÉPART', ...report.history.map(line)].join('\n')]
      : []),
    ['CAISSE', ...[...report.balance, report.finalBalance].map(line)].join(
      '\n',
    ),
    ...(report.pots.rows.length
      ? [
          [
            'POTS REMIS',
            ...report.pots.rows.map(
              ([period, name, value]) => `${period} : ${name}, ${value}`,
            ),
          ].join('\n'),
        ]
      : []),
    'PAR MEMBRE',
    ...rows.map((row) =>
      [
        row[0],
        ...row
          .slice(1)
          .map(
            (value, i) =>
              value &&
              `• ${header[i + 1]} : ${value.replace(/\n(.*)/, ' ($1)')}`,
          )
          .filter(Boolean),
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
      margin: 40,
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
      // Jamais un titre seul en bas de page.
      if (doc.y + 90 > bottom()) doc.addPage();
      doc.y += 14;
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

    if (report.history.length) {
      heading('Avant le départ');
      rowsOf(report.history.slice(0, -1));
      doc.font('Helvetica-Bold');
      rowsOf(report.history.slice(-1));
    }

    heading('Caisse');
    rowsOf(report.balance);
    doc.font('Helvetica-Bold').fontSize(12);
    rowsOf([report.finalBalance]);

    const table = ({ header, rows, total }: Table, widths: number[]) => {
      const tableRow = (cells: string[], bold: boolean, color = MUTED) => {
        const font = () =>
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
        font();
        const height = Math.max(
          ...cells.map((text, i) =>
            doc.heightOfString(text, { width: widths[i] - 6 }),
          ),
        );
        if (doc.y + height + 6 > bottom()) {
          doc.addPage();
          if (cells !== header) tableRow(header, true);
        }
        const y = doc.y + 3;
        font().fillColor(bold ? color : TEXT);
        let x = left;
        cells.forEach((text, i) => {
          doc.text(text, i === 0 ? x : x + 6, y, {
            width: widths[i] - 6,
            align: i === 0 || header[i] === 'Remis à' ? 'left' : 'right',
          });
          x += widths[i];
        });
        doc.y = y + height + 3;
        doc
          .moveTo(left, doc.y)
          .lineTo(left + width, doc.y)
          .lineWidth(0.5)
          .strokeColor(BORDER)
          .stroke();
      };
      tableRow(header, true);
      rows.forEach((row) => tableRow(row, false));
      if (total) tableRow(total, true, TEXT);
    };

    if (report.pots.rows.length) {
      heading('Pots remis');
      table(report.pots, [width * 0.3, width * 0.4, width * 0.3]);
    }

    // Un tableau qui tient sur une page n'est pas coupé en deux.
    const needed =
      80 +
      report.members.rows.reduce(
        (acc, row) => acc + (row.some((cell) => cell.includes('\n')) ? 29 : 18),
        0,
      );
    const page = bottom() - doc.page.margins.top;
    if (doc.y + needed > bottom() && needed <= page) doc.addPage();
    heading('Par membre');
    const count = report.members.header.length;
    const nameWidth = width * (count > 4 ? 0.22 : 0.4);
    table(report.members, [
      nameWidth,
      ...Array(count - 1).fill((width - nameWidth) / (count - 1)),
    ]);

    doc.moveDown(1.2);
    doc.font('Helvetica').fontSize(9.5).fillColor(MUTED);
    report.notes.forEach((note) => {
      if (doc.y + doc.heightOfString(note, { width }) > bottom()) doc.addPage();
      doc.text(note, left, doc.y, { width });
      doc.moveDown(0.4);
    });
    doc.end();
  });
}
