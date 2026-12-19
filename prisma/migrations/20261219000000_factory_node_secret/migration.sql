-- Shared key between the Studio proxy and the Ad Factory VPS (x-factory-key).
ALTER TABLE "FactoryNode" ADD COLUMN "secret" TEXT;
