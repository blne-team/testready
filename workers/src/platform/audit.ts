/** A SQL expression for a part of an audit entry that is read from the rows the entry is written over. */
export class AuditSql<T = unknown> {
  declare private readonly value: T
  constructor(readonly sql: string) {}
}

/** A SQL expression over the entry's rows (see `AuditCondition.from`), such as the id of the row a change touched. */
export const auditSql = (sql: string) => new AuditSql<string>(sql)
