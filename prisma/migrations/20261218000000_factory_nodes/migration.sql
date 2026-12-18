-- Ad Factory on several computers: the single endpoint row becomes a registry of nodes,
-- each owned by the editor whose computer announced it.
CREATE TABLE "FactoryNode" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "ownerId" TEXT,
    "ownerName" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FactoryNode_pkey" PRIMARY KEY ("id")
);

INSERT INTO "FactoryNode" ("id", "name", "url", "updatedAt")
SELECT 'mac', 'Studio Mac', "url", "updatedAt" FROM "FactoryEndpoint" WHERE "id" = 'current';

DROP TABLE "FactoryEndpoint";
