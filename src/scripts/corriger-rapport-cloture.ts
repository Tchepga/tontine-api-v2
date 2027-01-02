import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { DataSource } from 'typeorm';
import { Deposit } from '../tontine/entities/deposit.entity';
import { MemberSeniority } from '../tontine/entities/member-seniority.entity';
import { PotDistribution } from '../tontine/entities/pot-distribution.entity';
import { RapportMeeting } from '../tontine/entities/rapport-meeting.entity';
import { Tontine } from '../tontine/entities/tontine.entity';
import { TontineStatus } from '../tontine/enum/tontine-status';
import { ClosureSnapshot } from '../tontine/types/closure-snapshot';
import { OpeningHistoryDto } from '../tontine/dto/opening-history.dto';
import {
  buildClosureReport,
  closureReportPdf,
  closureReportText,
} from '../tontine/utilities/closure-report.helper';
import { fundOf, roundToCents } from '../tontine/utilities/fund.helper';
import { saveRapportFile } from '../tontine/utilities/rapport-file.helper';
import { StatusDeposit } from '../tontine/enum/status-deposit';

/**
 * Corrige le rapport d'une tontine déjà clôturée : argent de départ de chacun
 * et retraits d'avant le départ. Le solde et les versements ne changent jamais,
 * et ce qui revient à chacun doit être exactement ce que le bureau a validé.
 *
 *   node dist/scripts/corriger-rapport-cloture.js controle  valeurs.json
 *   node dist/scripts/corriger-rapport-cloture.js appliquer valeurs.json
 *   node dist/scripts/corriger-rapport-cloture.js annuler   sauvegarde.json
 */
export interface Correction {
  titre: string;
  /** Argent de départ par identifiant. */
  departs: Record<string, number>;
  /** Montants validés par le bureau : le calcul doit tomber dessus. */
  revient: Record<string, number>;
  avantLeDepart: OpeningHistoryDto;
  /** Le bureau a confirmé à qui les pots ont été remis. */
  potsConfirmes?: boolean;
}

interface Backup {
  tontineId: number;
  openingHistory: OpeningHistoryDto | null;
  closureSnapshot: ClosureSnapshot;
  seniorities: { memberId: number; openingCapital: number }[];
  rapport: {
    id: number;
    content: string;
    attachmentFilename: string | null;
    updatedAt: Date | null;
  };
}

/** Nom de famille de remplissage, comme « XXXXX » : ne pas l'imprimer. */
const withoutFiller = <T extends { lastname?: string }>(person: T): T =>
  person && /^x{2,}$/i.test(person.lastname?.trim() ?? '')
    ? { ...person, lastname: '' }
    : person;

const sum = (values: number[]) =>
  roundToCents(values.reduce((acc, value) => acc + value, 0));

/** Partage au centime près ; les centimes restants vont aux plus grands restes. */
export function splitCents(amount: number, weights: number[]): number[] {
  const cents = Math.round(amount * 100);
  const total = weights.reduce((acc, weight) => acc + weight, 0);
  const exact = weights.map((weight) => (cents * weight) / total);
  const parts = exact.map(Math.floor);
  const left = cents - parts.reduce((acc, part) => acc + part, 0);
  exact
    .map((value, i) => ({ i, rest: value - parts[i] }))
    .sort((a, b) => b.rest - a.rest)
    .slice(0, left)
    .forEach(({ i }) => parts[i]++);
  return parts.map((part) => part / 100);
}

function check(ok: boolean, message: string) {
  if (!ok) throw new Error(message);
}

export async function prepareCorrection(
  db: DataSource,
  correction: Correction,
  now = new Date(),
) {
  const found = await db.getRepository(Tontine).find({
    where: { title: correction.titre, status: TontineStatus.CLOSED },
    relations: [
      'members',
      'members.user',
      'config',
      'config.partOrders',
      'config.partOrders.member',
      'cashFlow',
    ],
  });
  check(found.length === 1, `Tontines clôturées trouvées : ${found.length}.`);
  const tontine = found[0];
  const rapports = await db.getRepository(RapportMeeting).find({
    where: { tontine: { id: tontine.id }, title: 'Rapport de clôture' },
    relations: ['author'],
  });
  check(
    rapports.length === 1,
    `Rapports de clôture trouvés : ${rapports.length}.`,
  );
  const rapport = rapports[0];
  const seniorities = await db
    .getRepository(MemberSeniority)
    .find({ where: { tontineId: tontine.id } });
  const deposits = await db.getRepository(Deposit).find({
    where: { cashFlow: { id: tontine.cashFlow.id } },
    relations: ['author'],
  });
  const distributions = await db.getRepository(PotDistribution).find({
    where: { cashFlow: { id: tontine.cashFlow.id } },
    relations: ['recipient'],
  });

  const usernameOf = (memberId: number) =>
    tontine.members.find((m) => m.id === memberId)?.user?.username;
  const { departs, revient, avantLeDepart } = correction;
  const before = tontine.closureSnapshot;
  check(
    Object.keys(departs).length === tontine.members.length &&
      seniorities.length === tontine.members.length,
    'Il faut le départ et l’ancienneté de chaque membre.',
  );

  const openings = new Map<number, number>();
  const capitals = before.memberShares.map((share) => {
    const depart = departs[usernameOf(share.memberId)];
    check(
      depart !== undefined,
      `Départ manquant : ${usernameOf(share.memberId)}.`,
    );
    openings.set(share.memberId, depart);
    const fund = deposits
      .filter(
        (d) =>
          d.author?.id === share.memberId &&
          d.status === StatusDeposit.APPROVED,
      )
      .map((d) => fundOf(d));
    return sum([depart, ...fund]);
  });
  // Le reste du départ se partage selon le départ, sans l'ancienneté.
  const starts = before.memberShares.map((s) => openings.get(s.memberId));
  const start = sum(starts);
  const rest = roundToCents(before.remainingBalance - sum(capitals));
  check(start > 0 && rest >= 0, `Reste à partager inattendu : ${rest}.`);
  const gains = splitCents(rest, starts);
  const memberShares = before.memberShares.map((share, i) => {
    const username = usernameOf(share.memberId);
    const shareAmount = sum([capitals[i], gains[i]]);
    check(
      shareAmount === revient?.[username],
      `${username} : calculé ${shareAmount}, validé ${revient?.[username]}.`,
    );
    return {
      ...share,
      capital: capitals[i],
      gainAmount: gains[i],
      sharePercent: roundToCents((starts[i] / start) * 100),
      shareAmount,
    };
  });
  check(
    sum(memberShares.map((s) => s.shareAmount)) ===
      roundToCents(before.remainingBalance),
    'Les parts ne font pas le solde.',
  );

  const author = withoutFiller(rapport.author);
  const closureSnapshot = { ...before, memberShares };
  const report = buildClosureReport({
    tontineTitle: tontine.title,
    closedAt: tontine.closedAt,
    closedBy: `${author?.firstname ?? ''} ${author?.lastname ?? ''}`.trim(),
    openingBalance: tontine.cashFlow.openingBalance,
    history: avantLeDepart,
    deposits,
    distributions: distributions.map((d) => ({
      ...d,
      recipient: withoutFiller(d.recipient),
    })),
    partOrders: (tontine.config?.partOrders ?? []).map((o) => ({
      ...o,
      member: withoutFiller(o.member),
    })),
    loopPeriod: tontine.config?.loopPeriod,
    snapshot: {
      ...closureSnapshot,
      memberShares: memberShares.map(withoutFiller),
    },
    potsConfirmed: correction.potsConfirmes,
    correctedAt: now,
    sharedByOpening: true,
  });
  const text = closureReportText(report);
  check(
    !!report.members.total &&
      !/perte|gain|ajustement|correspond pas|Membre \d/i.test(text),
    `Un écart reste dans le rapport :\n${text}`,
  );

  const backup: Backup = {
    tontineId: tontine.id,
    openingHistory: tontine.openingHistory ?? null,
    closureSnapshot: before,
    seniorities: seniorities.map(({ memberId, openingCapital }) => ({
      memberId,
      openingCapital,
    })),
    rapport: {
      id: rapport.id,
      content: rapport.content,
      attachmentFilename: rapport.attachmentFilename,
      updatedAt: rapport.updatedAt,
    },
  };
  const next = (attachmentFilename: string): Backup => ({
    tontineId: tontine.id,
    openingHistory: avantLeDepart,
    closureSnapshot,
    seniorities: [...openings].map(([memberId, openingCapital]) => ({
      memberId,
      openingCapital,
    })),
    rapport: {
      id: rapport.id,
      content: text,
      attachmentFilename,
      updatedAt: now,
    },
  });
  return { text, pdf: await closureReportPdf(report), backup, next };
}

/** Écrit un état complet : sert à corriger comme à annuler. */
export function writeState(db: DataSource, state: Backup) {
  return db.transaction(async (manager) => {
    await manager.getRepository(Tontine).update(state.tontineId, {
      openingHistory: state.openingHistory,
      closureSnapshot: state.closureSnapshot,
    });
    for (const { memberId, openingCapital } of state.seniorities) {
      await manager
        .getRepository(MemberSeniority)
        .update({ tontineId: state.tontineId, memberId }, { openingCapital });
    }
    const { id, ...fields } = state.rapport;
    await manager.getRepository(RapportMeeting).update(id, fields);
  });
}

async function main([mode, file]: string[]) {
  check(
    ['controle', 'appliquer', 'annuler'].includes(mode) && !!file,
    'Usage : corriger-rapport-cloture.js controle|appliquer|annuler fichier.json',
  );
  const input = JSON.parse(readFileSync(file, 'utf8'));
  const { default: db } = await import('../database/data-source');
  await db.initialize();
  try {
    if (mode === 'annuler') {
      await writeState(db, input);
      console.log('Ancien rapport remis.');
      return;
    }
    const { text, pdf, backup, next } = await prepareCorrection(db, input);
    console.log(text);
    if (mode === 'controle') {
      console.log("\nContrôle terminé, rien n'a été modifié.");
      return;
    }
    mkdirSync('backup', { recursive: true });
    const saved = `backup/rapport-cloture-${Date.now()}.json`;
    writeFileSync(saved, JSON.stringify(backup), { mode: 0o600 });
    await writeState(
      db,
      next(await saveRapportFile('rapport-de-cloture.pdf', pdf)),
    );
    console.log(`\nRapport corrigé. Pour annuler : ${saved}`);
  } finally {
    await db.destroy();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Arrêt, rien n'a été modifié : ${error.message}`);
    process.exit(1);
  });
}
