import { startMockServer } from "./server";

const port = Number(process.env.PORT ?? 2567);
const mock = await startMockServer(port);
console.log(`mock party server on ${mock.url} (point the client at it with VITE_PARTY_SERVER=${mock.url})`);
const stop = () => void mock.close().then(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
