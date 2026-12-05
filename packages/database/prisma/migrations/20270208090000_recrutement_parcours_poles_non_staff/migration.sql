ALTER TABLE "staff_hierarchies" ADD COLUMN "isStaff" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "custom_forms" ADD COLUMN "recruitmentFlow" JSONB;
ALTER TABLE "recruitment_candidatures" ADD COLUMN "stepIndex" INTEGER NOT NULL DEFAULT 0;
