import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '../view/editor';
import { App } from './App';
import './style.css';

const ed = new Editor();
(window as unknown as { ed: Editor }).ed = ed;
/** If the interface breaks, the map is still in memory: save it and offer a restart. */
class Guard extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(e: Error) { console.error(e); void ed.autosave(); }
  render() { return this.state.err ? <div className="crash"><h1>Something went wrong</h1><p>Your map was kept safe and can be recovered after a restart.</p><pre>{this.state.err.message}</pre><button className="btn primary" onClick={() => location.reload()}>Restart</button></div> : this.props.children; }
}
createRoot(document.getElementById('root')!).render(<Guard><App ed={ed} /></Guard>);
