/** Augments `Navigator` with WebHID/WebUSB device shapes used by Ledger transport. */
declare global {
    interface Navigator {
        hid?: {
            requestDevice: (options: { filters: Array<{ vendorId: number; productId?: number }> }) => Promise<
                Array<{
                    vendorId: number;
                    productId: number;
                    productName?: string;
                    opened: boolean;
                    close?: () => Promise<void>;
                }>
            >;
            getDevices: () => Promise<
                Array<{
                    vendorId: number;
                    productId: number;
                    productName?: string;
                    opened: boolean;
                    close?: () => Promise<void>;
                }>
            >;
        };
        usb?: {
            requestDevice: (options: { filters: Array<{ vendorId: number; productId?: number }> }) => Promise<{
                vendorId: number;
                productId: number;
                productName?: string;
                opened: boolean;
                close?: () => Promise<void>;
            }>;
            getDevices: () => Promise<
                Array<{
                    vendorId: number;
                    productId: number;
                    productName?: string;
                    opened: boolean;
                    close?: () => Promise<void>;
                }>
            >;
        };
    }
}

export {};
