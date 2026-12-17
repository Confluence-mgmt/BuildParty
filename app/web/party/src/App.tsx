import { BrowserRouter, Route, Routes } from "react-router";
import { HomePage, JoinPage } from "./components/JoinPage";
import { PartyPage } from "./components/PartyPage";
import { AccountPage, MyGamesPage } from "./components/AccountPage";
import { RemixPage } from "./components/RemixPage";
import { httpAccountApi, type AccountApi } from "./net/account";
import { httpApi, type PartyApi } from "./net/api";
import { GalleryPage, GamePage, PublishPage } from "./components/GalleryPages";
import { httpGalleryApi, type GalleryApi } from "./net/gallery";
import { connectColyseus, type Connect } from "./net/connection";
import { AdminPage } from "./components/Safety";
import { httpSafetyApi, type SafetyApi } from "./net/safety";
import { HealthPage } from "./components/HealthPage";
import { httpHealthApi, type HealthApi } from "./net/health";

const defaultAccounts = httpAccountApi();
const defaultGallery = httpGalleryApi();
const defaultSafety = httpSafetyApi();
const defaultHealth = httpHealthApi();

export function App({
  api = httpApi(),
  connect = connectColyseus,
  accounts = defaultAccounts,
  gallery = defaultGallery,
  safety = defaultSafety,
  health = defaultHealth,
}: {
  api?: PartyApi;
  connect?: Connect;
  accounts?: AccountApi;
  gallery?: GalleryApi;
  safety?: SafetyApi;
  health?: HealthApi;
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
        <Route path="/me/publish" element={<PublishPage api={gallery} />} />
        <Route path="/gallery" element={<GalleryPage api={gallery} />} />
        <Route path="/gallery/:slug" element={<GamePage api={gallery} />} />
        <Route path="/admin" element={<AdminPage api={safety} />} />
        <Route path="/admin/health" element={<HealthPage api={health} />} />
        <Route path="*" element={<p className="page">Nothing here. Open your invite link again.</p>} />
      </Routes>
    </BrowserRouter>
  );
}
