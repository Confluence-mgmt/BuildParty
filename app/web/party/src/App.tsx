import { BrowserRouter, Route, Routes } from "react-router";
import { HomePage, JoinPage } from "./components/JoinPage";
import { PartyPage } from "./components/PartyPage";
import { AccountPage, MyGamesPage } from "./components/AccountPage";
import { RemixPage } from "./components/RemixPage";
import { httpAccountApi, type AccountApi } from "./net/account";
import { httpApi, type PartyApi } from "./net/api";
import { connectColyseus, type Connect } from "./net/connection";
import { AdminPage } from "./components/Safety";
import { httpSafetyApi, type SafetyApi } from "./net/safety";

const defaultAccounts = httpAccountApi();
const defaultSafety = httpSafetyApi();

export function App({
  api = httpApi(),
  connect = connectColyseus,
  accounts = defaultAccounts,
  safety = defaultSafety,
}: {
  api?: PartyApi;
  connect?: Connect;
  accounts?: AccountApi;
  safety?: SafetyApi;
}) {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage api={api} />} />
        <Route path="/join/:token" element={<JoinPage api={api} />} />
        <Route path="/party/:id" element={<PartyPage connect={connect} />} />
        <Route path="/account" element={<AccountPage api={accounts} />} />
        <Route path="/me/games" element={<MyGamesPage api={accounts} />} />
        <Route path="/remix/:gameId" element={<RemixPage />} />
        <Route path="/admin" element={<AdminPage api={safety} />} />
        <Route path="*" element={<p className="page">Nothing here. Open your invite link again.</p>} />
      </Routes>
    </BrowserRouter>
  );
}
