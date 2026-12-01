import { Component, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideCharts, withDefaultRegisterables } from 'ng2-charts';
import { ResultsStore } from '../../core/results.store';
import { RunPanel } from '../../shared/run-panel/run-panel';
import { ToothStrip } from '../../shared/tooth-strip';
import { RetentionDetails } from './retention-details';
import { RevenueDetails } from './revenue-details';

/** Technical page: watch the pipeline run live and see how the results were produced. */
@Component({
  selector: 'app-analysis',
  imports: [RouterLink, RunPanel, RetentionDetails, RevenueDetails, ToothStrip],
  providers: [provideCharts(withDefaultRegisterables())],
  styleUrl: './analysis.css',
  template: `
    <div class="record">
      <app-tooth-strip />

      <div class="record-head">
        <div>
          <h1>Analysis details</h1>
          <p class="lead">
            How the results are produced: data cleaning with PySpark, the data mining models and how
            well they perform. The
            <a routerLink="/retention">Follow-ups</a> and <a routerLink="/revenue">Revenue</a> pages show
            the same results in plain language.
          </p>
        </div>
      </div>

      <app-run-panel
        heading="Live analysis pipeline"
        description="Runs by itself a few seconds after a patient or visit changes, and when the server starts. It loads the visit records, cleans them once with PySpark, then runs K-Means for patient retention, and the Random Forest forecast and Apriori for revenue."
      />

      <section class="part" aria-labelledby="retention-section">
        <div class="part-head">
          <h2 id="retention-section">Patient retention: K-Means clustering</h2>
        </div>
        <app-retention-details />
      </section>

      <section class="part" aria-labelledby="revenue-section">
        <div class="part-head">
          <h2 id="revenue-section">Revenue: Random Forest forecast and Apriori rules</h2>
        </div>
        <app-revenue-details />
      </section>
    </div>
  `,
})
export class Analysis implements OnInit {
  private readonly store = inject(ResultsStore);

  ngOnInit(): void {
    this.store.load('retention');
    this.store.load('revenue');
  }
}
