/** Minimal `chrome.*` and build-time globals for UI bundles that avoid full `@types/chrome`. */
declare const __APP_VERSION__: string;

declare namespace chrome {
    namespace runtime {
        const id: string;
        function getURL(path: string): string;
        function sendMessage(message: unknown): Promise<unknown>;
    }
    namespace tabs {
        function create(props: { url: string }): void;
    }
    namespace windows {
        const WINDOW_ID_CURRENT: number;
        function create(props: Record<string, unknown>): void;
        function getCurrent(): Promise<{ id?: number }>;
    }

    namespace sidePanel {
        function setPanelBehavior(behavior: { openPanelOnActionClick: boolean }): Promise<void>;
        function setOptions(options: { tabId?: number; path?: string; enabled?: boolean }): Promise<void>;
        function open(options: { windowId?: number; tabId?: number }): Promise<void>;
        function close(options: { windowId?: number; tabId?: number }): Promise<void>;
        function getPanelBehavior(): Promise<{ openPanelOnActionClick?: boolean }>;
        function getOptions(options: { tabId?: number }): Promise<{ tabId?: number; path?: string; enabled?: boolean }>;
    }

    namespace action {
        function setPopup(details: { popup: string }): Promise<void>;
        function getPopup(details: { tabId?: number; windowId?: number }): Promise<string>;
        function openPopup(options?: { windowId?: number }): Promise<void>;
    }

    namespace i18n {
        function getUILanguage(): string;
    }

    namespace storage {
        interface StorageChange {
            oldValue?: unknown;
            newValue?: unknown;
        }
        namespace local {
            function get(key: string): Promise<Record<string, unknown>>;
            function set(items: Record<string, unknown>): Promise<void>;
        }
        const onChanged: {
            addListener(cb: (changes: Record<string, StorageChange>, areaName: string) => void): void;
            removeListener(cb: (changes: Record<string, StorageChange>, areaName: string) => void): void;
        };
    }
}
