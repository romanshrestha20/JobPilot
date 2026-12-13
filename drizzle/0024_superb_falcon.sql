DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'job_tag'
      AND column_name = 'id'
  ) THEN
    ALTER TABLE "job_tag" DROP COLUMN "id";
  END IF;
END $$;
