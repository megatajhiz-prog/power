import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Stand-in for tabs that are planned but not built in this slice (PFD, report). */
@Component({ selector: 'app-placeholder-tab', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p class="text-muted">Not implemented yet.</p>` })
export class PlaceholderTabComponent {}
