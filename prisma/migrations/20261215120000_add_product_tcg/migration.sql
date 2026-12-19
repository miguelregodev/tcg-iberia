BEGIN;

CREATE TABLE "Tcg" (
  "id" TEXT NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "slug" VARCHAR(100) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "Tcg_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tcg_slug_key" ON "Tcg"("slug");

INSERT INTO "Tcg" ("id", "name", "slug") VALUES
  ('pokemon', 'Pokémon', 'pokemon'),
  ('one-piece', 'One Piece', 'one-piece'),
  ('dragon-ball', 'Dragon Ball', 'dragon-ball'),
  ('disney-lorcana', 'Disney Lorcana', 'disney-lorcana'),
  ('yugi-oh', 'Yugi-Oh', 'yugi-oh');

-- PostgreSQL fills existing rows with the constant default without rewriting them.
ALTER TABLE "Product" ADD COLUMN "tcgId" TEXT NOT NULL DEFAULT 'pokemon';
ALTER TABLE "Product" ADD CONSTRAINT "Product_tcgId_fkey"
  FOREIGN KEY ("tcgId") REFERENCES "Tcg"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Product_tcgId_language_idx" ON "Product"("tcgId", "language");

COMMIT;
