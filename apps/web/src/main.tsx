import { render } from 'solid-js/web';
// Global layers first, so each screen's own stylesheet wins a tie in the cascade.
import './fonts.css';
import './style.css';
import './ui/ui.css';
import App from './App';
render(() => <App />, document.getElementById('root')!);
