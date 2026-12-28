#!/usr/bin/env node
/**
 * Compte de démonstration pour les équipes de validation d'Apple et de Google.
 *
 *   node scripts/demo-tontine.mjs plan
 *   node scripts/demo-tontine.mjs creer   --api https://… [--oui]
 *   node scripts/demo-tontine.mjs annuler --api https://… [--oui]
 *
 * Passe seulement par l'API publique, comme l'application. Les personnes sont
 * fictives et n'ont pas d'e-mail : aucun message ne part. Les mots de passe
 * sont tirés au hasard et écrits dans un fichier hors du dépôt, lisible par son
 * seul propriétaire. Ils ne sont jamais affichés.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';

const TITLE = 'Tontine des Amis';
const CONTRIBUTION = 100;
const FUND = 10;
const PAST_MONTHS = 4;
// Le nom du président doit donner un identifiant encore libre : l'API retrouve
// par son nom le premier membre d'une nouvelle tontine.
const PRESIDENT = { firstname: 'Awa', lastname: 'Demo', username: 'awa.demo' };
const OTHERS = [
  { firstname: 'Clarisse', lastname: 'Mbarga', role: 'VICE_PRESIDENT' },
  { firstname: 'Ibrahim', lastname: 'Koné', role: 'ACCOUNT_MANAGER' },
  { firstname: 'Moussa', lastname: 'Traoré', role: 'OFFICE_MANAGER' },
  { firstname: 'Nadia', lastname: 'Fotso' },
  { firstname: 'Serge', lastname: 'Kamga', role: 'SECRETARY' },
];
// Numéro réservé aux œuvres de fiction par l'Arcep : il n'est à personne.
const PHONE = '+33639980000';

const [command, ...args] = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};
const file = option('--fichier') ?? join(homedir(), 'thoua-demo.json');

const now = new Date();
const day = (monthOffset, date, hour = 12) =>
  new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, date, hour),
  ).toISOString();
/** Jamais dans le futur, même au début du mois. */
const paymentDay = (monthOffset) =>
  monthOffset === 0 ? day(0, Math.min(5, now.getUTCDate()), 0) : day(monthOffset, 5);

const plan = () => `Ce script crée, par l'inscription normale de l'API :
- 6 comptes fictifs : ${[PRESIDENT, ...OTHERS].map((m) => `${m.firstname} ${m.lastname}`).join(', ')}
- la tontine « ${TITLE} » : ${CONTRIBUTION} € par mois et ${FUND} € de fonds, 6 parts
- ${PAST_MONTHS * 6} versements de ${CONTRIBUTION + FUND} € pour les ${PAST_MONTHS} mois passés, et 4 pour ce mois
- 1 versement de Nadia Fotso à valider ; Serge Kamga n'a pas encore payé
- 1 réunion le mois prochain et 1 rapport de réunion
Aucun e-mail ni SMS n'est envoyé. Mots de passe : ${file}`;

let api;
async function call(method, path, { token, tontineId, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${api}/api${path}`, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(tontineId && { 'tontine-id': String(tontineId) }),
      },
      body: body && JSON.stringify(body),
    });
    // Cinq connexions par minute au plus.
    if (response.status === 429 && attempt < 8) {
      console.log('Limite de l’API atteinte, j’attends 15 secondes…');
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      continue;
    }
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(`${method} ${path} : ${response.status} ${text}`);
      error.status = response.status;
      throw error;
    }
    return text ? JSON.parse(text) : undefined;
  }
}

const login = async ({ username, password }) =>
  (await call('POST', '/auth/login', { body: { username, password } })).token;

const write = (state) =>
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });

async function confirm(question) {
  if (args.includes('--oui')) return;
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question(`${question} Tape « oui » : `);
  input.close();
  if (answer.trim().toLowerCase() !== 'oui') {
    console.log('Rien n’a été fait.');
    process.exit(0);
  }
}

async function create() {
  if (existsSync(file)) {
    throw new Error(`${file} existe déjà : lance d'abord « annuler ».`);
  }
  console.log(plan());
  await confirm(`Créer tout cela sur ${api} ?`);

  // Le fichier est écrit avant chaque inscription : une panne au milieu reste
  // annulable.
  const state = { api, tontineId: null, comptes: [] };
  const register = async (person, path, context) => {
    const account = {
      username: null,
      nom: `${person.firstname} ${person.lastname}`,
      password: randomBytes(12).toString('base64url'),
    };
    state.comptes.push(account);
    write(state);
    const member = await call('POST', path, {
      ...context,
      body: {
        firstname: person.firstname,
        lastname: person.lastname,
        password: account.password,
        phone: PHONE,
        country: 'FR',
      },
    });
    account.username = member.username;
    write(state);
    return { ...account, id: member.id };
  };

  const president = await register(PRESIDENT, '/member/register-president');
  if (president.username !== PRESIDENT.username) {
    throw new Error(
      `L'identifiant ${PRESIDENT.username} est déjà pris. Lance « annuler ».`,
    );
  }
  const token = await login(president);
  const tontine = await call('POST', '/tontine', {
    token,
    body: {
      title: TITLE,
      currency: 'EUR',
      members: [
        {
          firstname: PRESIDENT.firstname,
          lastname: PRESIDENT.lastname,
          phone: PHONE,
          country: 'FR',
        },
      ],
      config: {
        defaultLoanRate: 0,
        defaultLoanDuration: 1,
        loopPeriod: 'MONTHLY',
        countPersonPerMovement: 1,
        movementType: 'ROTATIVE',
        countMaxMember: 12,
        systemType: 'PART',
        contributionPerShare: CONTRIBUTION,
        fundEnabled: true,
        fundPerShare: FUND,
      },
    },
  });
  if (tontine.members[0].id !== president.id) {
    throw new Error('La tontine n’a pas le bon président. Lance « annuler ».');
  }
  const tontineId = tontine.id;
  state.tontineId = tontineId;
  write(state);
  const context = { token, tontineId };
  const base = `/tontine/${tontineId}`;

  const members = [president];
  for (const person of OTHERS) {
    // Créer puis ajouter : la recherche par nom pourrait trouver un vrai membre.
    const member = await register(person, '/member', context);
    await call('PATCH', `${base}/member`, {
      ...context,
      body: { memberId: member.id },
    });
    if (person.role) {
      await call('PATCH', `${base}/member/${member.id}/roles`, {
        ...context,
        body: { roles: [person.role] },
      });
    }
    members.push(member);
  }
  for (const [index, member] of members.entries()) {
    await call('POST', `${base}/config/part-order`, {
      ...context,
      body: {
        memberId: member.id,
        order: index + 1,
        period: day(index - PAST_MONTHS, 28),
      },
    });
  }

  const pay = (member, monthOffset, payer = context) =>
    call('POST', `${base}/deposit`, {
      ...payer,
      body: {
        amount: CONTRIBUTION + FUND,
        currency: 'EUR',
        memberId: member.id,
        status: 'PENDING',
        cashFlowId: tontine.cashFlow.id,
        reasons: 'VERSEMENT',
        creationDate: paymentDay(monthOffset),
      },
    });
  for (let month = -PAST_MONTHS; month < 0; month++) {
    for (const member of members) await pay(member, month);
  }
  for (const member of members.slice(0, 4)) await pay(member, 0);
  const nadia = members[4];
  await pay(nadia, 0, { token: await login(nadia), tontineId });

  await call('POST', '/event', {
    ...context,
    body: {
      tontineId,
      title: 'Réunion mensuelle',
      type: 'MEETING',
      description: 'Remise du pot et point sur les cotisations.',
      startDate: day(1, 9, 18),
      participants: members.map(({ id }) => id),
    },
  });
  await call('POST', `${base}/rapport`, {
    ...context,
    body: {
      title: 'Réunion du mois dernier',
      content:
        'Tous les membres ont versé leur cotisation. Le pot a été remis à Moussa Traoré.',
    },
  });
  await call('PATCH', `${base}/select-tontine`, context);

  console.log(`\nTerminé. Compte à donner à Apple : ${president.username}`);
  console.log(`Son mot de passe est dans ${file}, à ne pas partager.`);
}

async function undo() {
  const state = JSON.parse(readFileSync(file, 'utf8'));
  if (state.api !== api) {
    throw new Error(`Ce fichier concerne ${state.api}, pas ${api}.`);
  }
  await confirm(
    `Supprimer la tontine n° ${state.tontineId} et ${state.comptes.length} comptes fictifs sur ${api} ?`,
  );
  const accounts = state.comptes.filter(({ username }) => username);
  const lost = state.comptes.length - accounts.length;
  if (state.tontineId) {
    const token = await login(accounts[0]);
    const current = await call('GET', `/tontine/${state.tontineId}`, {
      token,
      tontineId: state.tontineId,
    });
    if (current.title !== TITLE) {
      throw new Error('Cette tontine ne porte plus le nom attendu : arrêt.');
    }
    // Supprimer la tontine laisserait en base ses versements et son ordre.
    const context = { token, tontineId: state.tontineId };
    const base = `/tontine/${state.tontineId}`;
    for (;;) {
      const { items } = await call('GET', `${base}/deposit?limit=50`, context);
      if (!items.length) break;
      for (const { id } of items) {
        await call('DELETE', `${base}/deposit/${id}`, context);
      }
    }
    for (const [list, path] of [
      [`/event/tontine/${state.tontineId}`, '/event'],
      [`${base}/rapport`, `${base}/rapport`],
      [`${base}/config/part-order`, `${base}/config/part-order`],
    ]) {
      for (const { id } of await call('GET', list, context)) {
        await call('DELETE', `${path}/${id}`, context);
      }
    }
    await call('DELETE', base, context);
    state.tontineId = null;
    write(state);
  }
  // Le président en dernier : il sert à supprimer la tontine.
  for (const account of accounts.reverse()) {
    const token = await login(account);
    await call('POST', '/member/delete-account', {
      token,
      body: { password: account.password },
    });
    state.comptes = state.comptes.filter((other) => other !== account);
    write(state);
  }
  if (lost) {
    throw new Error(`${lost} inscription(s) interrompue(s) : voir ${file}.`);
  }
  renameSync(file, `${file}.annule-${Date.now()}`);
  console.log('Terminé : la tontine et les comptes fictifs sont supprimés.');
}

try {
  if (command === 'plan') {
    console.log(plan());
  } else if (command === 'creer' || command === 'annuler') {
    const url = new URL(option('--api') ?? '');
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) throw new Error('HTTPS requis.');
    api = url.origin;
    await (command === 'creer' ? create() : undo());
  } else {
    throw new Error('Commande attendue : plan, creer ou annuler.');
  }
} catch (error) {
  console.error(`Échec : ${error.message}`);
  if (command === 'creer' && existsSync(file)) {
    console.error('Pour tout retirer : même commande avec « annuler ».');
  }
  process.exit(1);
}
