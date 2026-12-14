import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { Api } from '../../nucleo/api';
import { Coincidencia, Estado, EstadoActualizacion, FiltrosTablero, Resumen, Vista } from '../../nucleo/modelos';
import { mensajeError } from '../../nucleo/sesion';

const PESTANAS: { valor: Vista; etiqueta: string }[] = [
  { valor: 'por_aplicar', etiqueta: 'Por aplicar' },
  { valor: 'postulada', etiqueta: 'Aplicadas' },
];

/** Pestaña a la que pertenece cada estado. */
export const vistaDe = (e: Estado): Vista => (e === 'postulada' || e === 'descartada' ? e : 'por_aplicar');
const TAMANO = 30;

// Nombre y sitio de cada fuente. Himalayas y Jobicy exigen credito visible con enlace.
const PORTALES: Record<string, { nombre: string; sitio: string }> = {
  linkedin: { nombre: 'LinkedIn', sitio: 'https://www.linkedin.com/jobs/' },
  computrabajo: { nombre: 'Computrabajo', sitio: 'https://co.computrabajo.com/' },
  elempleo: { nombre: 'Elempleo', sitio: 'https://www.elempleo.com/' },
  getonbrd: { nombre: 'Get on Board', sitio: 'https://www.getonbrd.com/' },
  jooble: { nombre: 'Jooble', sitio: 'https://co.jooble.org/' },
  careerjet: { nombre: 'Careerjet', sitio: 'https://www.careerjet.com.co/' },
  himalayas: { nombre: 'Himalayas', sitio: 'https://himalayas.app/' },
  jobicy: { nombre: 'Jobicy', sitio: 'https://jobicy.com/' },
  spe: { nombre: 'Servicio Público de Empleo', sitio: 'https://www.buscadordeempleo.gov.co/' },
  smartrecruiters: { nombre: 'Página de la empresa', sitio: '' },
  successfactors: { nombre: 'Página de la empresa', sitio: '' },
  empresa: { nombre: 'Página de la empresa', sitio: '' },
};

@Component({
  selector: 'app-tablero',
  imports: [FormsModule, DatePipe, DecimalPipe],
  templateUrl: './tablero.html',
  styleUrl: './tablero.css',
})
export class Tablero implements OnInit, OnDestroy {
  private readonly api = inject(Api);

  readonly pestanas = PESTANAS;
  readonly filtros = signal<FiltrosTablero>({ estado: 'por_aplicar', min_puntaje: 0, buscar: '', orden: 'puntaje' });
  readonly items = signal<Coincidencia[]>([]);
  readonly total = signal(0);
  readonly resumen = signal<Resumen | null>(null);
  readonly cargando = signal(false);
  readonly error = signal('');
  readonly abierta = signal<string | null>(null);
  readonly hayMas = computed(() => this.items().length < this.total());
  readonly actualizacion = signal<EstadoActualizacion | null>(null);
  readonly avisoActualizacion = signal('');
  readonly actualizando = computed(() => this.actualizacion()?.en_curso ?? false);

  private sondeo?: ReturnType<typeof setInterval>;

  private temporizador?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    this.cargar();
    this.consultarActualizacion();
  }

  ngOnDestroy(): void {
    clearInterval(this.sondeo);
  }

  async consultarActualizacion(): Promise<void> {
    try {
      const estado = await firstValueFrom(this.api.estadoActualizacion());
      const termino = this.actualizando() && !estado.en_curso;
      this.actualizacion.set(estado);
      if (estado.en_curso) this.iniciarSondeo();
      if (termino) {
        clearInterval(this.sondeo);
        this.sondeo = undefined;
        const nuevas = estado.fuentes.reduce((s, f) => s + (f.vacantes_nuevas ?? 0), 0);
        this.avisoActualizacion.set(nuevas === 0 ? 'Actualización terminada: no hay vacantes nuevas.'
          : `Actualización terminada: ${nuevas} ${nuevas === 1 ? 'vacante nueva' : 'vacantes nuevas'}.`);
        this.cargar();
      }
    } catch {
      /* el estado es informativo: si falla, el tablero sigue funcionando */
    }
  }

  async actualizarAhora(): Promise<void> {
    this.avisoActualizacion.set('');
    this.error.set('');
    try {
      this.actualizacion.set(await firstValueFrom(this.api.actualizarAhora()));
      this.iniciarSondeo();
    } catch (e) {
      this.error.set(mensajeError(e));
    }
  }

  private iniciarSondeo(): void {
    this.sondeo ??= setInterval(() => this.consultarActualizacion(), 4000);
  }

  textoFuente(f: { estado: string | null; configurada: boolean; vacantes_nuevas: number | null; error: string | null }): string {
    if (!f.configurada) return 'sin configurar';
    if (f.estado === 'en_curso') return 'actualizando…';
    if (f.estado === 'error') return 'con error';
    if (f.estado === 'ok') return f.vacantes_nuevas === 1 ? '1 nueva' : `${f.vacantes_nuevas ?? 0} nuevas`;
    return 'sin datos';
  }

  conteo(vista: Vista): number | null {
    const r = this.resumen();
    if (!r) return null;
    return Object.entries(r.por_estado)
      .filter(([e]) => vistaDe(e as Estado) === vista)
      .reduce((s, [, n]) => s + (n ?? 0), 0);
  }


  cambiarFiltro(cambio: Partial<FiltrosTablero>, demora = 0): void {
    this.filtros.update((f) => ({ ...f, ...cambio }));
    clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.cargar(), demora);
  }

  async cargar(mas = false): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      const desde = mas ? this.items().length : 0;
      const [pagina, resumen] = await Promise.all([
        firstValueFrom(this.api.coincidencias(this.filtros(), TAMANO, desde)),
        mas ? Promise.resolve(this.resumen()) : firstValueFrom(this.api.resumen()),
      ]);
      this.items.set(mas ? [...this.items(), ...pagina.items] : pagina.items);
      this.total.set(pagina.total);
      this.resumen.set(resumen);
    } catch (e) {
      this.error.set(mensajeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  alternar(c: Coincidencia): void {
    this.abierta.set(this.abierta() === c.id ? null : c.id);
    if (c.estado === 'nueva') this.marcar(c, 'vista', false);
  }

  abrirOferta(c: Coincidencia): void {
    if (c.estado === 'nueva') this.marcar(c, 'vista', false);
  }

  async marcar(c: Coincidencia, estado: Estado, recargar = true): Promise<void> {
    try {
      const r = await firstValueFrom(this.api.cambiar(c.id, { estado }));
      this.items.update((lista) => lista.map((x) => (x.id === c.id ? { ...x, estado: r.estado } : x)));
      const sale = vistaDe(estado) !== this.filtros().estado;
      if (recargar && sale) {
        this.items.update((lista) => lista.filter((x) => x.id !== c.id));
        this.total.update((t) => t - 1);
      }
      this.resumen.set(await firstValueFrom(this.api.resumen()));
    } catch (e) {
      this.error.set(mensajeError(e));
    }
  }

  async guardarNotas(c: Coincidencia, notas: string): Promise<void> {
    if ((c.notas ?? '') === notas) return;
    try {
      await firstValueFrom(this.api.cambiar(c.id, { notas }));
      this.items.update((lista) => lista.map((x) => (x.id === c.id ? { ...x, notas } : x)));
    } catch (e) {
      this.error.set(mensajeError(e));
    }
  }

  modalidad(m: string | null): string {
    return ({ presencial: 'Presencial', remoto: 'Remoto', hibrido: 'Híbrido' } as Record<string, string>)[m ?? ''] ?? '';
  }

  portal(p: string | null): string {
    return PORTALES[p ?? '']?.nombre ?? p ?? '';
  }

  /** Respaldo cuando el enlace del portal caduca (Careerjet, Jooble) o lleva al inicio (SPE). */
  buscarOferta(c: Coincidencia): string {
    const partes = [`"${c.titulo}"`, c.empresa, c.portal === 'spe' ? 'Servicio Público de Empleo' : 'empleo Colombia'];
    return 'https://www.google.com/search?q=' + encodeURIComponent(partes.filter(Boolean).join(' '));
  }

  sitioPortal(p: string | null): string | null {
    return PORTALES[p ?? '']?.sitio || null;
  }

  nivel(p: number | null): string {
    if (p === null) return 'pendiente';
    if (p >= 80) return 'alto';
    if (p >= 50) return 'medio';
    return 'bajo';
  }
}
