import { BrowserRouter, Route, Routes } from "react-router";
import { HomePage, JoinPage } from "./components/JoinPage";
import { PartyPage } from "./components/PartyPage";
import { AccountPage, MyGamesPage } from "./components/AccountPage";
import { RemixPage } from "./components/RemixPage";
import { httpAccountApi, httpDevicesApi, type AccountApi, type DevicesApi } from "./net/account";
import { DevicesPage } from "./components/DevicesPage";
import { httpApi, type PartyApi } from "./net/api";
import { GalleryPage, GamePage, PublishPage } from "./components/GalleryPages";
import { httpGalleryApi, type GalleryApi } from "./net/gallery";
import { connectColyseus, type Connect } from "./net/connection";
import { AdminPage } from "./components/Safety";
import { httpSafetyApi, type SafetyApi } from "./net/safety";
import { LegalDoc, LegalIndex, LicencesPage, SiteFooter } from "../../legal/LegalPages";

const defaultAccounts = httpAccountApi();
const defaultGallery = httpGalleryApi();
const defaultSafety = httpSafetyApi();
const defaultDevices = httpDevicesApi();

export function App({
  api = httpApi(),
  connect = connectColyseus,
  accounts = defaultAccounts,
  gallery = defaultGallery,
  safety = defaultSafety,
  devices = defaultDevices,
}: {
  api?: PartyApi;
  connect?: Connect;
  accounts?: AccountApi;
  gallery?: GalleryApi;
  safety?: SafetyApi;
  devices?: DevicesApi;
}) {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage api={api} />} />
        <Route path="/join/:token" element={<JoinPage api={api} />} />
        <Route path="/party/:id" element={<PartyPage connect={connect} />} />
        <Route path="/account" element={<AccountPage api={accounts} />} />
        <Route path="/me/games" element={<MyGamesPage api={accounts} />} />
        <Route path="/account/devices" element={<DevicesPage api={devices} />} />
        <Route path="/remix/:gameId" element={<RemixPage />} />
        <Route path="/me/publish" element={<PublishPage api={gallery} />} />
        <Route path="/gallery" element={<GalleryPage api={gallery} />} />
        <Route path="/gallery/:slug" element={<GamePage api={gallery} />} />
        <Route path="/admin" element={<AdminPage api={safety} />} />
        <Route path="/legal" element={<LegalIndex />} />
        <Route path="/legal/licenses" element={<LicencesPage />} />
        <Route path="/legal/:page" element={<LegalDoc />} />
        <Route path="*" element={<p className="page">Nothing here. Open your invite link again.</p>} />
      </Routes>
      <SiteFooter />
    </BrowserRouter>
  );
}
