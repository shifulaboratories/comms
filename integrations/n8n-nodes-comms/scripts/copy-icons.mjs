import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('dist/nodes/Comms', { recursive: true });
copyFileSync('nodes/Comms/comms.svg', 'dist/nodes/Comms/comms.svg');
mkdirSync('dist/credentials', { recursive: true });
copyFileSync('nodes/Comms/comms.svg', 'dist/credentials/comms.svg');
