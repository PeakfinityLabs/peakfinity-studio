-- Muse Zone: Meta Muse Video 2 (fal) generations, and projects tagged by zone.
-- Additive only: existing projects default to "omni".
ALTER TYPE "GenModel" ADD VALUE 'MUSE_VIDEO_2';

ALTER TABLE "OmniProject" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'omni';
