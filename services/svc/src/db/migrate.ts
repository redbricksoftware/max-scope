import { AppDataSource } from '../data-source.js';

const action = process.argv[2] ?? 'run';

async function main() {
  await AppDataSource.initialize();
  try {
    if (action === 'revert') {
      await AppDataSource.undoLastMigration();
      console.log('Reverted last migration.');
    } else {
      const executed = await AppDataSource.runMigrations();
      console.log(`Executed ${executed.length} migration(s).`);
    }
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
