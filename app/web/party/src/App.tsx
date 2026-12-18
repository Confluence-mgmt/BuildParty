import { BrowserRouter, Route, Routes } from "react-router";
import { JoinCodePage, JoinPage } from "./components/JoinPage";
import { HomePage } from "./components/Landing";
import { ErrorPage, ErrorRoute } from "./components/ErrorPage";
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
import { HealthPage } from "./components/HealthPage";
import { httpHealthApi, type HealthApi } from "./net/health";
import { DevShellPage, DevUiPage } from "./components/ui/Gallery";

const defaultAccounts = httpAccountApi();
const defaultGallery = httpGalleryApi();
const defaultSafety = httpSafetyApi();
const defaultDevices = httpDevicesApi();
const defaultHealth = httpHealthApi();

export function App({
  api = httpApi(),
  connect = connectColyseus,
  accounts = defaultAccounts,
  gallery = defaultGallery,
  safety = defaultSafety,
  devices = defaultDevices,
  health = defaultHealth,
}: {
  api?: PartyApi;
  connect?: Connect;
  accounts?: AccountApi;
  gallery?: GalleryApi;
  safety?: SafetyApi;
  devices?: DevicesApi;
  health?: HealthApi;
}) {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage api={api} gallery={gallery} />} />
        <Route path="/join" element={<JoinCodePage api={api} />} />
        <Route path="/join/:token" element={<JoinPage api={api} />} />
        <Route path="/party/:id" element={<PartyPage connect={connect} />} />
        <Route path="/account" element={<AccountPage api={accounts} />} />
        <Route path="/me/games" element={<MyGamesPage api={accounts} />} />
        <Route path="/account/devices" element={<DevicesPage api={devices} />} />
        <Route path="/remix/:gameId" element={<RemixPage />} />
        <Route path="/me/publish" element={<PublishPage api={gallery} />} />
        <Route path="/gallery" element={<GalleryPage api={gallery} levels={safety} />} />
        <Route path="/gallery/:slug" element={<GamePage api={gallery} levels={safety} />} />
        <Route path="/admin" element={<AdminPage api={safety} />} />
        <Route path="/legal" element={<LegalIndex />} />
        <Route path="/legal/licenses" element={<LicencesPage />} />
        <Route path="/legal/:page" element={<LegalDoc />} />
        <Route path="/admin/health" element={<HealthPage api={health} />} />
        <Route path="/oops/:kind" element={<ErrorRoute />} />
        {/* UI-1: the design system gallery and the shell with sample content. */}
        <Route path="/dev/ui" element={<DevUiPage />} />
        <Route path="/dev/ui/shell" element={<DevShellPage />} />
        <Route path="*" element={<ErrorPage kind="not-found" />} />
      </Routes>
      <SiteFooter />
    </BrowserRouter>
  );
}
