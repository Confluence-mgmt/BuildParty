import { BrowserRouter, Route, Routes } from "react-router";
import { HomePage, JoinPage } from "./components/JoinPage";
import { PartyPage } from "./components/PartyPage";
import { AccountPage, MyGamesPage } from "./components/AccountPage";
import { RemixPage } from "./components/RemixPage";
import { httpAccountApi, type AccountApi } from "./net/account";
import { httpApi, type PartyApi } from "./net/api";
import { connectColyseus, type Connect } from "./net/connection";

const defaultAccounts = httpAccountApi();

export function App({ api = httpApi(), connect = connectColyseus, accounts = defaultAccounts }: { api?: PartyApi; connect?: Connect; accounts?: AccountApi }) {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage api={api} />} />
        <Route path="/join/:token" element={<JoinPage api={api} />} />
        <Route path="/party/:id" element={<PartyPage connect={connect} />} />
        <Route path="/account" element={<AccountPage api={accounts} />} />
        <Route path="/me/games" element={<MyGamesPage api={accounts} />} />
        <Route path="/remix/:gameId" element={<RemixPage />} />
        <Route path="*" element={<p className="page">Nothing here. Open your invite link again.</p>} />
      </Routes>
    </BrowserRouter>
  );
}
