import path from 'node:path';
import { PRODUCT_TOURS } from '@/ui/tour/tourRegistry';
import { productTourStorageKey } from '@/ui/tour/tourStorage';

export const EXTENSION_DIST_DIR = path.resolve(process.cwd(), 'dist/chromium');
export const LOCALNET_IMAGE_NAME = process.env.LOCALNET_IMAGE_NAME ?? 'ghcr.io/raofoundation/subtensor-localnet:main';
export const LOCALNET_RUN_ARGS = process.env.E2E_LOCALNET_RUN_ARGS?.split(/\s+/).filter(Boolean) ?? [];
export const LOCALNET_CONTAINER_NAME_PREFIX = 'TaoswapWallet_e2e_localnet';
export const LOCALNET_WS_ENDPOINT = process.env.E2E_LOCALNET_WS ?? 'ws://127.0.0.1:9944';
export const LOCALNET_HTTP_ENDPOINT = process.env.E2E_LOCALNET_HTTP ?? 'http://127.0.0.1:9944';
export const LOCALNET_RPC_PORT = 9944;
export const LOCALNET_SECONDARY_RPC_PORT = 9945;
export const LOCALNET_FIXTURE_TIMEOUT_MS = 10 * 60_000;
export const LOCALNET_READY_TIMEOUT_MS = 120_000;
export const LOCALNET_READY_POLL_MS = 1_000;
export const LOCALNET_READY_LOG_PATTERN = 'Imported #1';
export const LOCALNET_RPC_CALL_TIMEOUT_MS = 30_000;
export const DOCKER_START_ATTEMPTS = 10;
export const DOCKER_START_POLL_MS = 3_000;
export const E2E_PASSWORD = 'TaoWalletE2ePassword123!';
export const E2E_FUNDED_AMOUNT_RAO = 5_000_000_000n;
export const E2E_TRANSFER_SETTLE_MS = 2_000;
export const E2E_LOCALNET_SETTLE_BLOCKS = 2;
export const E2E_DISABLED_SUBNET_TEMPO = 0;
export const E2E_DISABLED_ADMIN_FREEZE_WINDOW = 0;
export const E2E_IMPORT_DERIVE_TIMEOUT_MS = 20_000;
export const E2E_UI_SETTLE_TIMEOUT_MS = 30_000;
export const E2E_ENDPOINT_SAVE_ATTEMPTS = 5;
export const E2E_ENDPOINT_SAVE_POLL_MS = 500;
export const E2E_ENDPOINT_SAVE_ATTEMPT_TIMEOUT_MS = 10_000;
export const E2E_BACK_NAV_ATTEMPTS = 5;
export const E2E_POPUP_URL_PATH = '/ui/popup/index.html';
export const E2E_SIDEPANEL_URL_PATH = '/ui/sidepanel/index.html';
export const E2E_EXTENSION_VIEWPORT = { width: 390, height: 700 } as const;
/** The popup's own size (`--popup-w` / `--popup-h` in tokens.css), for checks of what fits in it. */
export const E2E_POPUP_VIEWPORT = { width: 380, height: 600 } as const;
export const E2E_BACKUP_FILE_NAME = 'tao-wallet-e2e-backup';
export const E2E_DEV_MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
export const E2E_ALICE_ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
export const E2E_BOB_ADDRESS = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
export const E2E_CHARLIE_ADDRESS = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
export const E2E_IMPORT_LABEL_PREFIX = 'E2E Import';
export const E2E_FIRST_RUN_LABEL_PREFIX = 'First Run Import';
export const E2E_DUPLICATE_SOURCE_LABEL = 'Duplicate Source';
export const E2E_BACKUP_ACCOUNT_LABEL = 'Backup Alice';
export const E2E_LOCALNET_ACCOUNT_LABEL = 'Alice Localnet';
export const E2E_DEV_ACCOUNT_ALICE_LABEL = 'Alice';
export const E2E_DEV_ACCOUNT_BOB_LABEL = 'Bob';
export const E2E_DEV_ACCOUNT_CHARLIE_LABEL = 'Charlie';
export const E2E_ROOT_NETUID = 0;
// Subtensor AccountIdConversion domain: runtime/src/lib.rs and staking/claim_root.rs.
export const E2E_BETA_ESCROW_ACCOUNT_DOMAIN = 'modlsubtensrbeta/esc';
export const E2E_ACCOUNT_ID_BYTES = 32;
export const E2E_TOUR_SEEN_LOCAL_STORAGE: Readonly<Record<string, string>> = Object.fromEntries(
    Object.values(PRODUCT_TOURS).map((tour) => [productTourStorageKey(tour), 'seen']),
);

export function isEnabledEnv(value: string | undefined): boolean {
    return value === '1' || value === 'true';
}
