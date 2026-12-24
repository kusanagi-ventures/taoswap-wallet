/** Calls `tick` every `intervalMs` while the page is shown, and as soon as it is shown again: a panel left behind reads nothing. */
export function pollWhileVisible(tick: () => void, intervalMs: number): () => void {
    let missed = false;
    const interval = setInterval(() => {
        if (document.hidden) missed = true;
        else tick();
    }, intervalMs);
    const onVisibilityChange = () => {
        if (document.hidden || !missed) return;
        missed = false;
        tick();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', onVisibilityChange);
    };
}
