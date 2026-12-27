import { QueryRunner } from 'typeorm';
import { AmountsToDouble1798405200000 } from './migrations/1798405200000-AmountsToDouble';

describe('Migration des montants en DOUBLE', () => {
  const run = async (type: string | null) => {
    const query = jest.fn((sql: string, _params?: string[]) =>
      Promise.resolve(
        sql.startsWith('SELECT') && type ? [{ type }] : [],
      ),
    );
    await new AmountsToDouble1798405200000().up({
      query,
    } as unknown as QueryRunner);
    return query.mock.calls
      .map(([sql]) => sql)
      .filter((sql) => sql.startsWith('ALTER'));
  };

  it('convertit les colonnes entières en gardant la nullabilité', async () => {
    const alters = await run('int');
    expect(alters).toHaveLength(5);
    expect(alters[0]).toContain('`deposit` MODIFY COLUMN `amount` double NOT NULL');
    expect(alters[4]).toContain('`interestRate` double NULL');
  });

  it('ne touche ni une colonne déjà en DOUBLE, ni une colonne absente', async () => {
    expect(await run('double')).toEqual([]);
    expect(await run(null)).toEqual([]);
  });
});
