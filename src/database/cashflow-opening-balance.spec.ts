import { QueryRunner } from 'typeorm';
import { CashFlowOpeningBalance1798387200000 } from './migrations/1798387200000-CashFlowOpeningBalance';

describe('Migration du solde reporté', () => {
  const run = async (columnCount: number) => {
    const query = jest.fn().mockResolvedValue([{ cnt: String(columnCount) }]);
    await new CashFlowOpeningBalance1798387200000().up({
      query,
    } as unknown as QueryRunner);
    return query.mock.calls.map(([sql]) => sql as string);
  };

  it('ajoute la colonne sans toucher aux soldes existants', async () => {
    const [, alter, update] = await run(0);
    expect(alter).toContain('NOT NULL DEFAULT 0');
    expect(update).toMatch(/SET c\.`openingBalance` = c\.`amount`/);
    expect(update).not.toMatch(/SET[^;]*c\.`amount` =[^;]*WHERE/);
  });

  it('termine la reprise si la colonne existe déjà', async () => {
    const [, ...queries] = await run(1);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('UPDATE');
  });
});
