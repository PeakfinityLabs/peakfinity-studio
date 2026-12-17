-- Ad Factory endpoint (the tunnel URL advertised by the computer running the factory). Additive: one new table.
CREATE TABLE "FactoryEndpoint" (
    "id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FactoryEndpoint_pkey" PRIMARY KEY ("id")
);
