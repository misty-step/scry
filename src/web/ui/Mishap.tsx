import { Component, type ReactNode } from 'react';
import { Button } from './Button';

/** Something broke while a page was being drawn. Without this the page would stay blank. */
export class Mishap extends Component<{ children: ReactNode }, { broke: boolean }> {
  override state = { broke: false };
  static getDerivedStateFromError() { return { broke: true }; }
  override componentDidCatch(e: unknown) { console.error('page', e); }
  override render() { return this.state.broke ? <main role="alert" style={{ minHeight: '100dvh', display: 'grid', placeContent: 'center', justifyItems: 'center', gap: '1.25rem', padding: '1.5rem' }}><h1 style={{ fontSize: '1.5rem' }}>This page stopped working.</h1><Button look="main" onClick={() => location.reload()}>Reload</Button></main> : this.props.children; }
}
