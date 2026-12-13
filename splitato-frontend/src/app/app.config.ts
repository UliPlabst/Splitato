import { ApplicationConfig, ErrorHandler, LOCALE_ID, provideZoneChangeDetection } from '@angular/core';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';
import { provideRouter, Routes } from '@angular/router';
import { HomeComponent } from './pages/home/home.component';
import { GroupComponent } from './pages/group/group.component';
import { PrivacyComponent } from './pages/privacy/privacy.component';
import { ImprintComponent } from './pages/imprint/imprint.component';
import { detectLocaleFromTimezone, lazyLoadLocale } from './utils/locale';
import { LOCALE } from './constants';
import { CustomErrorHandler } from './services/error-handler';
import { provideAnimations } from '@angular/platform-browser/animations';
import { AboutComponent } from './pages/about/about.component';
import { ThirdPartyComponent } from './pages/third-party/third-party.component';

const routes: Routes = [
  { 
    path: "",
    component: HomeComponent
  },
  { 
    path: "privacy",
    component: PrivacyComponent
  },
  { 
    path: "imprint",
    component: ImprintComponent
  },
  { 
    path: "about",
    component: AboutComponent
  },
  { 
    path: "third-party",
    component: ThirdPartyComponent
  },
  { 
    path: "group/:id",
    component: GroupComponent
  }
];

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }), 
    provideRouter(routes),
    {
      provide: LOCALE_ID,
      useFactory: () => LOCALE
    },
    {
      provide: ErrorHandler,
      useClass: CustomErrorHandler
    },
    {
      provide: MAT_FORM_FIELD_DEFAULT_OPTIONS,
      useValue: {
        floatLabel: "always",
        appearance: "outline"
      }
    },
    provideAnimations()
  ]
};

