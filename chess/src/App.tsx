import {App} from '@wearables-ui-toolkit/mrbd';
import {
  ReactRouterNavigationProvider,
  ReactRouterPageTransition,
} from '@wearables-ui-toolkit/mrbd/react-router';
import {BrowserRouter, Route, Routes} from 'react-router-dom';
import {GamePage} from './GamePage';
import {HomePage, JoinPage} from './HomePages';

export default function Root() {
  return (
    <BrowserRouter>
      <ReactRouterNavigationProvider>
        <App>
          <ReactRouterPageTransition>
            {({location}) => (
              <Routes location={location}>
                <Route path="/" element={<HomePage />} />
                <Route path="/join" element={<JoinPage />} />
                <Route path="/game/:code" element={<GamePage />} />
              </Routes>
            )}
          </ReactRouterPageTransition>
        </App>
      </ReactRouterNavigationProvider>
    </BrowserRouter>
  );
}
