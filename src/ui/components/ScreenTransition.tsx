/**
 * Reusable popup/approval UI: ScreenTransition.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { currentScreen, navDirection } from '../lib/navigate';

export function ScreenTransition({ children }: { children: ComponentChildren }) {
    const [displayedScreen, setDisplayedScreen] = useState(currentScreen.value);
    const [displayedChildren, setDisplayedChildren] = useState(children);
    const [animClass, setAnimClass] = useState('');
    const [animKey, setAnimKey] = useState(0);
    // Read with the children it goes with: read in the effect, it can already be the next screen, drawn with these children.
    const screen = currentScreen.value;

    useEffect(() => {
        if (screen === displayedScreen) {
            setDisplayedChildren(children);
            return;
        }

        const dir = navDirection.value;
        if (dir === 'none') {
            setDisplayedScreen(screen);
            setDisplayedChildren(children);
            setAnimClass('');
            return;
        }

        setAnimClass(`screen-enter-${dir}`);
        setAnimKey((k) => k + 1);
        setDisplayedScreen(screen);
        setDisplayedChildren(children);
    }, [screen, children]);

    return (
        <div key={animKey} class={`screen ${animClass}`}>
            {displayedChildren}
        </div>
    );
}
