import { useRef, useState } from 'preact/hooks';

interface SecretCopyWarningSessionOptions {
    revision: number;
    acknowledgedRevision: number | null;
    onAcknowledgedRevisionChange: (revision: number) => void;
}

export function useSecretCopyWarningSession({
    revision,
    acknowledgedRevision,
    onAcknowledgedRevisionChange,
}: SecretCopyWarningSessionOptions) {
    const [warningRevision, setWarningRevision] = useState<number | null>(null);
    const acknowledgedRevisionRef = useRef(acknowledgedRevision);
    const previousAcknowledgedRevisionRef = useRef(acknowledgedRevision);
    const callbackEpochRef = useRef(0);

    if (previousAcknowledgedRevisionRef.current !== acknowledgedRevision) {
        previousAcknowledgedRevisionRef.current = acknowledgedRevision;
        acknowledgedRevisionRef.current = acknowledgedRevision;
    }

    const callbackEpoch = callbackEpochRef.current;
    const onCopySucceeded = () => {
        if (callbackEpoch !== callbackEpochRef.current) return;
        if (acknowledgedRevisionRef.current === revision) return;
        setWarningRevision(revision);
    };

    const acknowledge = () => {
        if (warningRevision === null) return;
        acknowledgedRevisionRef.current = warningRevision;
        onAcknowledgedRevisionChange(warningRevision);
        setWarningRevision(null);
    };

    const invalidatePendingCopies = () => {
        callbackEpochRef.current += 1;
        setWarningRevision(null);
    };

    return {
        warningOpen: warningRevision !== null,
        onCopySucceeded,
        acknowledge,
        invalidatePendingCopies,
    };
}
