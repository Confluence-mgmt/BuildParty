import { BrowserRouter, Route, Routes } from "react-router";
import { HomePage, JoinPage } from "./components/JoinPage";
import { PartyPage } from "./components/PartyPage";
import { httpApi, type PartyApi } from "./net/api";
import { connectColyseus, type Connect } from "./net/connection";

export function App({ api = httpApi(), connect = connectColyseus }: { api?: PartyApi; connect?: Connect }) {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage api={api} />} />
        <Route path="/join/:token" element={<JoinPage api={api} />} />
        <Route path="/party/:id" element={<PartyPage connect={connect} />} />
        <Route path="*" element={<p className="page">Nothing here. Open your invite link again.</p>} />
      </Routes>
    </BrowserRouter>
  );
}
