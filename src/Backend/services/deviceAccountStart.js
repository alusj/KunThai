// Imported first by main.jsx, before any module reads what the phone kept.
import { browserStorages, claimDeviceForAccount, savedAccountId } from "./deviceAccountGuard.js";

const storages = browserStorages();
claimDeviceForAccount(savedAccountId(storages.local), storages);
