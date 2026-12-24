import { i18n } from '../../i18n';
import { InfoLabel, type FeeLineItem } from '../components/FeeBreakdown';

export interface MultisigReserves {
    multisigDepositRao?: string;
    announcementDepositRao?: string;
}

/** What an operation of a multisig reserves: on the signatory who opens it, and on the multisig when it announces. */
export function multisigReserveItems({ multisigDepositRao, announcementDepositRao }: MultisigReserves): FeeLineItem[] {
    const line = (name: 'depositMultisig' | 'depositAnnouncement', amountRao: string): FeeLineItem => ({
        label: (
            <InfoLabel
                text={i18n.t(`accounts:multisig.initiate.${name}`)}
                tooltip={i18n.t(`accounts:multisig.initiate.${name}Tooltip`)}
            />
        ),
        amountRao,
        type: 'deposit',
    });
    return [
        ...(multisigDepositRao ? [line('depositMultisig', multisigDepositRao)] : []),
        ...(announcementDepositRao
            ? [
                  {
                      ...line('depositAnnouncement', announcementDepositRao),
                      // Another account's, and only once the others approve.
                      excludeFromTotal: multisigDepositRao !== undefined,
                  },
              ]
            : []),
    ];
}
