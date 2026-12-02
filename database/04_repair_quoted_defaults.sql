/*
  Repair expression defaults accidentally stored as string literals.
  Only the known malformed date and numeric expressions are changed.
  Existing rows and valid defaults are left untouched. Safe to re-run.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @repairs TABLE (
    table_name sysname NOT NULL,
    column_name sysname NOT NULL,
    constraint_name sysname NOT NULL,
    expression nvarchar(32) NOT NULL
);

INSERT INTO @repairs (table_name, column_name, constraint_name, expression)
SELECT t.name, c.name, dc.name,
    CASE
        WHEN ty.name IN ('datetime', 'datetime2', 'smalldatetime')
             AND LOWER(REPLACE(dc.definition, ' ', '')) IN
                 (N'(''(sysdatetime())'')', N'(n''(sysdatetime())'')')
            THEN N'(SYSDATETIME())'
        WHEN ty.name IN ('datetime', 'datetime2', 'smalldatetime')
             AND LOWER(REPLACE(dc.definition, ' ', '')) IN
                 (N'(''(getdate())'')', N'(n''(getdate())'')')
            THEN N'(GETDATE())'
        WHEN ty.name IN ('bit', 'int', 'smallint', 'tinyint', 'bigint')
             AND LOWER(REPLACE(dc.definition, ' ', '')) IN
                 (N'(''((0))'')', N'(n''((0))'')')
            THEN N'(0)'
        WHEN ty.name IN ('bit', 'int', 'smallint', 'tinyint', 'bigint')
             AND LOWER(REPLACE(dc.definition, ' ', '')) IN
                 (N'(''((1))'')', N'(n''((1))'')')
            THEN N'(1)'
    END
FROM sys.default_constraints dc
JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id
JOIN sys.tables t ON t.object_id = c.object_id
JOIN sys.types ty ON ty.user_type_id = c.user_type_id
WHERE t.schema_id = SCHEMA_ID(N'dbo')
  AND (
      (ty.name IN ('datetime', 'datetime2', 'smalldatetime')
       AND LOWER(REPLACE(dc.definition, ' ', '')) IN
           (N'(''(sysdatetime())'')', N'(n''(sysdatetime())'')',
            N'(''(getdate())'')', N'(n''(getdate())'')'))
      OR
      (ty.name IN ('bit', 'int', 'smallint', 'tinyint', 'bigint')
       AND LOWER(REPLACE(dc.definition, ' ', '')) IN
           (N'(''((0))'')', N'(n''((0))'')',
            N'(''((1))'')', N'(n''((1))'')'))
  );

DECLARE @table sysname, @column sysname, @constraint sysname, @expression nvarchar(32);
DECLARE @statement nvarchar(max);
DECLARE repairs CURSOR LOCAL FAST_FORWARD FOR
    SELECT table_name, column_name, constraint_name, expression FROM @repairs;

BEGIN TRY
    BEGIN TRANSACTION;
    OPEN repairs;
    FETCH NEXT FROM repairs INTO @table, @column, @constraint, @expression;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @statement = N'ALTER TABLE dbo.' + QUOTENAME(@table) +
            N' DROP CONSTRAINT ' + QUOTENAME(@constraint) +
            N'; ALTER TABLE dbo.' + QUOTENAME(@table) +
            N' ADD CONSTRAINT ' + QUOTENAME(@constraint) +
            N' DEFAULT ' + @expression + N' FOR ' + QUOTENAME(@column) + N';';
        EXEC sys.sp_executesql @statement;
        FETCH NEXT FROM repairs INTO @table, @column, @constraint, @expression;
    END
    CLOSE repairs;
    DEALLOCATE repairs;
    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;

SELECT table_name, column_name, constraint_name, expression AS repaired_default
FROM @repairs
ORDER BY table_name, column_name;
