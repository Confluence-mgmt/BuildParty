import { BrowserRouter, Route, Routes } from "react-router";
import { HomePage, JoinPage } from "./components/JoinPage";
import { PartyPage } from "./components/PartyPage";
import { AccountPage, MyGamesPage } from "./components/AccountPage";
import { httpAccountApi, type AccountApi } from "./net/account";
import { httpApi, type PartyApi } from "./net/api";
import { GalleryPage, GamePage, PublishPage } from "./components/GalleryPages";
import { httpGalleryApi, type GalleryApi } from "./net/gallery";
import { connectColyseus, type Connect } from "./net/connection";

const defaultAccounts = httpAccountApi();
const defaultGallery = httpGalleryApi();

export function App({
  api = httpApi(),
  connect = connectColyseus,
  accounts = defaultAccounts,
  gallery = defaultGallery,
}: {
  api?: PartyApi;
  connect?: Connect;
  accounts?: AccountApi;
  gallery?: GalleryApi;
}) {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage api={api} />} />
        <Route path="/join/:token" element={<JoinPage api={api} />} />
        <Route path="/party/:id" element={<PartyPage connect={connect} />} />
        <Route path="/account" element={<AccountPage api={accounts} />} />
        <Route path="/me/games" element={<MyGamesPage api={accounts} />} />
        <Route path="/me/publish" element={<PublishPage api={gallery} />} />
        <Route path="/gallery" element={<GalleryPage api={gallery} />} />
        <Route path="/gallery/:slug" element={<GamePage api={gallery} />} />
        <Route path="*" element={<p className="page">Nothing here. Open your invite link again.</p>} />
      </Routes>
    </BrowserRouter>
  );
}
