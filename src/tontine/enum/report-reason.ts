export enum ReportReason {
  UNPAID = 'UNPAID',
  LATE = 'LATE',
  ABSENCE = 'ABSENCE',
  RULES = 'RULES',
  OTHER = 'OTHER',
  /** Créé par l'API avec une suspension ou une exclusion, jamais choisi. */
  SANCTION = 'SANCTION',
}

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  [ReportReason.UNPAID]: 'cotisation impayée',
  [ReportReason.LATE]: 'retards répétés',
  [ReportReason.ABSENCE]: 'absences répétées',
  [ReportReason.RULES]: 'non-respect des règles',
  [ReportReason.OTHER]: 'autre motif',
  [ReportReason.SANCTION]: 'sanction',
};

/** Assez graves pour avertir d'autres tontines. Une exclusion l'est toujours. */
export const SERIOUS_REASONS = [
  ReportReason.UNPAID,
  ReportReason.RULES,
  ReportReason.SANCTION,
];
