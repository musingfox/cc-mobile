check:
    bunx biome lint .
    bunx biome format .
    bunx tsc --noEmit
    bun test
