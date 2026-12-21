-- CreateEnum
CREATE TYPE "BallotSecrecy" AS ENUM ('OPEN', 'SECRET');

-- CreateEnum
CREATE TYPE "VotingMethod" AS ENUM ('CHOOSE', 'APPROVAL');

-- CreateEnum
CREATE TYPE "ThresholdComparison" AS ENUM ('AT_LEAST', 'MORE_THAN');

-- CreateEnum
CREATE TYPE "AbstentionRule" AS ENUM ('EXCLUDED', 'INCLUDED');

-- CreateEnum
CREATE TYPE "VoteChoice" AS ENUM ('YES', 'NO', 'ABSTAIN');

-- AlterTable
ALTER TABLE "elections" ADD COLUMN     "abstentionRule" "AbstentionRule" NOT NULL DEFAULT 'EXCLUDED',
ADD COLUMN     "ballotSecrecy" "BallotSecrecy" NOT NULL DEFAULT 'OPEN',
ADD COLUMN     "hideResultsUntilClose" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "showOpenBallotNote" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "thresholdComparison" "ThresholdComparison" NOT NULL DEFAULT 'AT_LEAST',
ADD COLUMN     "thresholdDenominator" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "thresholdNumerator" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "votingMethod" "VotingMethod" NOT NULL DEFAULT 'CHOOSE';

-- AlterTable
ALTER TABLE "voting_tokens" ADD COLUMN     "receiptReference" TEXT;

-- AlterTable
ALTER TABLE "votes" ADD COLUMN     "choice" "VoteChoice" NOT NULL DEFAULT 'YES';

-- AlterTable
ALTER TABLE "candidate_tallies" ADD COLUMN     "abstainCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "noCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "result_declarations" (
    "id" TEXT NOT NULL,
    "electionId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "electedCandidateIds" TEXT[],
    "note" TEXT,
    "declaredById" TEXT,
    "declaredByName" TEXT NOT NULL,
    "declaredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "result_declarations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "result_declarations_positionId_key" ON "result_declarations"("positionId");

-- CreateIndex
CREATE INDEX "result_declarations_electionId_idx" ON "result_declarations"("electionId");

-- CreateIndex
CREATE UNIQUE INDEX "voting_tokens_receiptReference_key" ON "voting_tokens"("receiptReference");

-- AddForeignKey
ALTER TABLE "result_declarations" ADD CONSTRAINT "result_declarations_electionId_fkey" FOREIGN KEY ("electionId") REFERENCES "elections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "result_declarations" ADD CONSTRAINT "result_declarations_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "positions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

