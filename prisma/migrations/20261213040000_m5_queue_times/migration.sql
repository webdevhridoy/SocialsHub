-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "queueTimes" TEXT[] DEFAULT ARRAY['11:00', '19:00']::TEXT[];

