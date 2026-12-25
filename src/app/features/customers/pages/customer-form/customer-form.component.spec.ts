import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { convertToParamMap } from '@angular/router';
import { MessageService } from 'primeng/api';
import { environment } from '../../../../../environments/environment';
import { CurrentSessionService } from '../../../../core/services/current-session';
import { buildAccount } from '../../../../core/testing/fake-account';
import { buildSessionToken } from '../../../../core/testing/fake-jwt';
import { TenantRole } from '../../../../shared/models/auth.model';
import { CustomerFormComponent } from './customer-form.component';

const base = `${environment.apiUrl}/customers`;
const CUSTOMER_ID = 'c-1';

// Un cliente como lo devuelve la API. Con permiso trae el bloque «fiscal»; sin él, la clave no aparece.
const customer = (overrides: Record<string, unknown> = {}, fiscal: Record<string, unknown> | null = null) => ({
    id: CUSTOMER_ID,
    type: 'Person',
    name: 'Juan Pérez',
    email: null,
    phone: null,
    address: 'Calle Mayor 1',
    notes: null,
    ...(fiscal ? { fiscal } : {}),
    ...overrides
});

const FISCAL = {
    legalName: 'José Ruiz',
    taxId: '12345678Z',
    fiscalAddressLine: 'Calle Mayor 1',
    fiscalPostalCode: '28001',
    fiscalCity: 'Madrid',
    fiscalProvince: 'Madrid'
};

const ALL_FISCAL = ['Customers.Read', 'Customers.ReadFiscal', 'Customers.Write'];
const WITHOUT_FISCAL = ['Customers.Read', 'Customers.Write'];

describe('CustomerFormComponent (spec 027 bloque 3)', () => {
    let fixture: ComponentFixture<CustomerFormComponent>;
    let component: CustomerFormComponent;
    let httpMock: HttpTestingController;
    let router: Router;

    function setup(role: TenantRole, permissions?: string[], id: string | null = CUSTOMER_ID): void {
        TestBed.overrideProvider(ActivatedRoute, { useValue: { snapshot: { paramMap: convertToParamMap(id ? { id } : {}) } } });
        const session = TestBed.inject(CurrentSessionService);
        session.establish(buildSessionToken());
        session.setAccount(buildAccount({ role, ...(permissions ? { permissions } : {}) }));
        httpMock = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
        spyOn(router, 'navigate').and.resolveTo(true);
        spyOn(TestBed.inject(MessageService), 'add');
        fixture = TestBed.createComponent(CustomerFormComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    }

    // Responde a la lectura inicial de la ficha cuando hay id.
    function loaded(body: object): void {
        httpMock.expectOne(`${base}/${CUSTOMER_ID}`).flush(body);
        fixture.detectChanges();
    }

    const host = () => fixture.nativeElement as HTMLElement;
    const input = (id: string) => host().querySelector<HTMLInputElement>(`#${id}`);
    const text = () => host().textContent ?? '';

    function type(values: Record<string, string>): void {
        for (const [id, value] of Object.entries(values)) {
            const el = input(id)!;
            el.value = value;
            el.dispatchEvent(new Event('input'));
        }
        fixture.detectChanges();
    }

    function submit(): void {
        host().querySelector('form')!.dispatchEvent(new Event('submit'));
        fixture.detectChanges();
    }

    beforeEach(() => TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), MessageService] }));

    afterEach(() => httpMock.verify());

    describe('la sección «Datos fiscales» según el permiso', () => {
        it('no se pinta sin Customers.ReadFiscal, ni siquiera vacía', () => {
            setup('Technician', ['Customers.Read', 'Customers.Write']);
            loaded(customer());

            expect(input('legalName')).toBeNull();
            expect(input('taxId')).toBeNull();
            expect(text()).not.toContain('Datos fiscales');
        });

        it('se pinta con Customers.ReadFiscal y carga los datos que devuelve la API', () => {
            setup('Owner', ALL_FISCAL);
            loaded(customer({}, FISCAL));

            expect(input('legalName')!.value).toBe('José Ruiz');
            expect(input('taxId')!.value).toBe('12345678Z');
            expect(input('fiscalAddressLine')!.value).toBe('Calle Mayor 1');
            expect(input('fiscalPostalCode')!.value).toBe('28001');
            expect(input('fiscalCity')!.value).toBe('Madrid');
            expect(input('fiscalProvince')!.value).toBe('Madrid');
        });

        it('con ReadFiscal pero sin Write, los campos fiscales quedan deshabilitados', () => {
            setup('Owner', ['Customers.Read', 'Customers.ReadFiscal']);
            loaded(customer({}, FISCAL));

            expect(input('taxId')!.disabled).toBeTrue();
            expect(input('legalName')!.disabled).toBeTrue();
        });
    });

    describe('la regla del domicilio fiscal (todo o nada)', () => {
        it('rellenar solo la dirección no se puede guardar y pide el mensaje de la API', () => {
            setup('Owner', ALL_FISCAL, null);
            httpMock.expectNone(`${base}`);
            type({ name: 'Ana', fiscalAddressLine: 'Calle Sur 2' });

            submit();

            httpMock.expectNone(`${base}`);
            expect(text()).toContain('Para el domicilio fiscal hacen falta la dirección, el código postal y la ciudad, o ninguno de los tres.');
        });

        it('con los tres campos del domicilio completos sí se envía', () => {
            setup('Owner', ALL_FISCAL, null);
            type({ name: 'Ana', fiscalAddressLine: 'Calle Sur 2', fiscalPostalCode: '28002', fiscalCity: 'Madrid' });

            submit();

            const req = httpMock.expectOne(base);
            expect(req.request.method).toBe('POST');
            expect(req.request.body.fiscalAddressLine).toBe('Calle Sur 2');
            expect(req.request.body.fiscalPostalCode).toBe('28002');
            expect(req.request.body.fiscalCity).toBe('Madrid');
            req.flush({ id: 'nuevo' });
        });
    });

    describe('el envío', () => {
        it('al editar manda el bloque fiscal entero aunque no se haya tocado (el PUT lo sustituye, R6)', () => {
            setup('Owner', ALL_FISCAL);
            loaded(customer({}, FISCAL));

            submit();

            const req = httpMock.expectOne(`${base}/${CUSTOMER_ID}`);
            expect(req.request.method).toBe('PUT');
            expect(req.request.body.taxId).toBe('12345678Z');
            expect(req.request.body.legalName).toBe('José Ruiz');
            expect(req.request.body.fiscalPostalCode).toBe('28001');
            req.flush(null, { status: 204, statusText: 'No Content' });
        });

        it('un campo fiscal vacío viaja como null, no como cadena vacía', () => {
            setup('Owner', ALL_FISCAL, null);
            type({ name: 'Ana', taxId: '   ' });

            submit();

            const req = httpMock.expectOne(base);
            expect(req.request.body.taxId).toBeNull();
            expect(req.request.body.legalName).toBeNull();
            req.flush({ id: 'nuevo' });
        });

        it('sin poder ver los datos fiscales no se guarda: el PUT los borraría sin que nadie lo vea', () => {
            setup('Technician', ['Customers.Read', 'Customers.Write']);
            loaded(customer());

            submit();

            httpMock.expectNone(`${base}/${CUSTOMER_ID}`);
            expect(component.errorMessage()).toContain('datos fiscales');
        });
    });

    describe('los errores de la API', () => {
        it('un NIF rechazado por la API aparece bajo el campo NIF', () => {
            setup('Owner', ALL_FISCAL);
            loaded(customer({}, FISCAL));
            submit();

            httpMock.expectOne(`${base}/${CUSTOMER_ID}`).flush(
                {
                    status: 400,
                    title: 'Error de validación',
                    detail: 'Hay datos no válidos.',
                    errors: [{ field: 'TaxId', code: 'customer.tax_id_invalid', message: 'El NIF, NIE o CIF del cliente no es válido. Revisa los números y la letra o dígito final.' }]
                },
                { status: 400, statusText: 'Bad Request' }
            );
            fixture.detectChanges();

            expect(text()).toContain('El NIF, NIE o CIF del cliente no es válido.');
        });

        it('el domicilio incompleto que devuelve la API (sin campo, por código) se pinta bajo el domicilio', () => {
            setup('Owner', ALL_FISCAL, null);
            // Pasa la pantalla (los tres campos completos) y la API responde con su regla de dominio por código.
            type({ name: 'Ana', fiscalAddressLine: 'Calle Sur 2', fiscalPostalCode: '28002', fiscalCity: 'Madrid' });
            submit();

            httpMock.expectOne(base).flush(
                {
                    status: 400,
                    title: 'Error de validación',
                    detail: 'Hay datos no válidos.',
                    errors: [{ field: '', code: 'customer.fiscal_address_incomplete', message: 'Para el domicilio fiscal hacen falta la dirección, el código postal y la ciudad, o ninguno de los tres.' }]
                },
                { status: 400, statusText: 'Bad Request' }
            );
            fixture.detectChanges();

            expect(component.fiscalAddress.errors?.['api']).toContain('Para el domicilio fiscal hacen falta');
            expect(text()).toContain('Para el domicilio fiscal hacen falta la dirección');
        });
    });
});
