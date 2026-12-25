import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MessageService } from 'primeng/api';
import { Observable } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TextareaModule } from 'primeng/textarea';
import { CurrentSessionService } from '../../../../core/services/current-session';
import { CUSTOMER_LIMITS, CUSTOMER_TYPE_LABELS, Customer, CustomerInput, CustomerType } from '../../../../shared/models/customer.model';
import { FieldError } from '../../../../shared/models/problem-details.model';
import { OperationResult } from '../../../../shared/models/result.model';
import { isValidSpanishPostalCode, isValidSpanishTaxId } from '../../../../shared/models/spanish-tax-id';
import { CustomerService } from '../../services/customer.service';

type FieldName = 'name' | 'email' | 'phone' | 'address' | 'notes';

// Los textos de la API (ErrorMessages.resx). Se repiten aquí para avisar antes de enviar; el que cuenta es el de la API.
const TAX_ID_MESSAGE = 'El NIF, NIE o CIF no es válido: revisa la letra o el dígito de control.';
const POSTAL_CODE_MESSAGE = 'Un código postal español: cinco cifras, de 01000 a 52999.';
const FISCAL_ADDRESS_MESSAGE = 'Para el domicilio fiscal hacen falta la dirección, el código postal y la ciudad, o ninguno de los tres.';

// Un NIF vacío es válido (el bloque fiscal es opcional). Si hay algo, se valida igual que en el dominio.
const taxIdValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
    const value = (control.value ?? '').trim();
    return !value || isValidSpanishTaxId(value) ? null : { taxId: true };
};

const postalCodeValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
    const value = (control.value ?? '').trim();
    return !value || isValidSpanishPostalCode(value) ? null : { postalCode: true };
};

// El domicilio fiscal es todo o nada (spec 027 R4): de sus tres campos, o ninguno o los tres.
const fiscalAddressSetValidator: ValidatorFn = (group: AbstractControl): ValidationErrors | null => {
    const filled = ['line', 'postalCode', 'city'].filter((name) => (group.get(name)?.value ?? '').trim() !== '').length;
    return filled === 0 || filled === 3 ? null : { fiscalAddressIncomplete: true };
};

// Alta (/customers/new) y edición (/customers/:id) en el mismo formulario.
@Component({
    selector: 'app-customer-form',
    standalone: true,
    imports: [ReactiveFormsModule, RouterModule, ButtonModule, InputTextModule, TextareaModule, SelectButtonModule, MessageModule],
    templateUrl: './customer-form.component.html'
})
export class CustomerFormComponent implements OnInit {
    private fb = inject(FormBuilder);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    private customerService = inject(CustomerService);
    private messageService = inject(MessageService);
    private session = inject(CurrentSessionService);

    readonly limits = CUSTOMER_LIMITS;
    readonly typeOptions = (Object.keys(CUSTOMER_TYPE_LABELS) as CustomerType[]).map((value) => ({ label: CUSTOMER_TYPE_LABELS[value], value }));

    // La sección fiscal se ve con Customers.ReadFiscal y se edita con Customers.Write (spec 027 R8, R9).
    readonly canReadFiscal = computed(() => this.session.can('Customers.ReadFiscal'));
    readonly canWriteFiscal = computed(() => this.session.can('Customers.Write'));

    readonly customerId = signal<string | null>(null);
    readonly loading = signal(false);
    readonly saving = signal(false);
    readonly errorMessage = signal<string | null>(null);

    // Los validadores repiten las reglas de la API para avisar antes de enviar. Son comodidad: la validación
    // que cuenta es la del servidor, y si rechaza algo, su mensaje por campo se pinta en ese campo (applyFieldErrors).
    readonly form = this.fb.nonNullable.group({
        type: this.fb.nonNullable.control<CustomerType>('Person'),
        name: ['', [Validators.required, Validators.maxLength(CUSTOMER_LIMITS.nameMaxLength)]],
        email: ['', [Validators.email]],
        phone: ['', [Validators.pattern(CUSTOMER_LIMITS.phonePattern)]],
        address: ['', [Validators.maxLength(CUSTOMER_LIMITS.addressMaxLength)]],
        notes: ['', [Validators.maxLength(CUSTOMER_LIMITS.notesMaxLength)]],
        fiscal: this.fb.nonNullable.group({
            legalName: ['', [Validators.maxLength(CUSTOMER_LIMITS.legalNameMaxLength)]],
            taxId: ['', [Validators.maxLength(CUSTOMER_LIMITS.taxIdInputMaxLength), taxIdValidator]],
            address: this.fb.nonNullable.group(
                {
                    line: ['', [Validators.maxLength(CUSTOMER_LIMITS.fiscalAddressLineMaxLength)]],
                    postalCode: ['', [postalCodeValidator]],
                    city: ['', [Validators.maxLength(CUSTOMER_LIMITS.fiscalCityMaxLength)]]
                },
                { validators: fiscalAddressSetValidator }
            ),
            province: ['', [Validators.maxLength(CUSTOMER_LIMITS.fiscalProvinceMaxLength)]]
        })
    });

    ngOnInit(): void {
        const id = this.route.snapshot.paramMap.get('id');
        if (!id) {
            if (!this.canWriteFiscal()) {
                this.form.controls.fiscal.disable();
            }
            return;
        }

        this.customerId.set(id);
        this.form.controls.type.disable();
        this.loading.set(true);
        this.customerService.get(id).subscribe((result) => {
            this.loading.set(false);
            if (!result.isSuccess || !result.data) {
                this.errorMessage.set(result.message);
                this.form.disable();
                return;
            }
            this.fill(result.data);
            if (!this.canWriteFiscal()) {
                this.form.controls.fiscal.disable();
            }
        });
    }

    save(): void {
        if (this.form.invalid || this.saving()) {
            this.form.markAllAsTouched();
            return;
        }
        const id = this.customerId();
        // El PUT sustituye el bloque fiscal entero: sin poder verlo no se puede guardar, o se borraría sin que nadie lo vea.
        if (id && !this.canReadFiscal()) {
            this.errorMessage.set('No puedes modificar este cliente: sus datos fiscales no están a tu alcance.');
            return;
        }
        this.saving.set(true);
        this.errorMessage.set(null);

        const input = this.toInput();
        const request: Observable<OperationResult<unknown>> = id ? this.customerService.update(id, input) : this.customerService.create(this.form.controls.type.value, input);

        request.subscribe((result) => {
            this.saving.set(false);
            if (result.isSuccess) {
                this.messageService.add({ severity: 'success', summary: id ? 'Cliente actualizado' : 'Cliente creado', detail: input.name });
                this.router.navigate(['/customers']);
                return;
            }
            this.errorMessage.set(result.message);
            this.applyFieldErrors(result.fieldErrors);
        });
    }

    hasError(field: FieldName): boolean {
        return this.shows(this.form.controls[field]);
    }

    errorText(field: FieldName): string {
        return this.textOf(this.form.controls[field]);
    }

    // Para los campos fiscales: se pasa el control concreto (o el grupo del domicilio).
    fiscalShows(control: AbstractControl): boolean {
        return this.shows(control);
    }

    fiscalText(control: AbstractControl): string {
        return this.textOf(control);
    }

    get fiscalAddress(): AbstractControl {
        return this.form.controls.fiscal.controls.address;
    }

    private shows(control: AbstractControl): boolean {
        return control.invalid && (control.touched || !!control.errors?.['api']);
    }

    private textOf(control: AbstractControl): string {
        const errors = control.errors ?? {};
        if (errors['api']) return errors['api'];
        if (errors['required']) return 'Obligatorio.';
        if (errors['maxlength']) return `Máximo ${errors['maxlength'].requiredLength} caracteres.`;
        if (errors['email']) return 'El email no es válido.';
        if (errors['pattern']) return 'El teléfono no es válido.';
        if (errors['taxId']) return TAX_ID_MESSAGE;
        if (errors['postalCode']) return POSTAL_CODE_MESSAGE;
        if (errors['fiscalAddressIncomplete']) return FISCAL_ADDRESS_MESSAGE;
        return '';
    }

    private fill(c: Customer): void {
        this.form.patchValue({ type: c.type, name: c.name, email: c.email ?? '', phone: c.phone ?? '', address: c.address ?? '', notes: c.notes ?? '' });
        // Sin el permiso la API no manda el bloque (la clave no aparece): la sección queda vacía, y no se manda nada.
        if (c.fiscal) {
            this.form.controls.fiscal.patchValue({
                legalName: c.fiscal.legalName ?? '',
                taxId: c.fiscal.taxId ?? '',
                address: {
                    line: c.fiscal.fiscalAddressLine ?? '',
                    postalCode: c.fiscal.fiscalPostalCode ?? '',
                    city: c.fiscal.fiscalCity ?? ''
                },
                province: c.fiscal.fiscalProvince ?? ''
            });
        }
    }

    // Campos vacíos como null, no "": así la API no guarda cadenas vacías como datos.
    private toInput(): CustomerInput {
        const v = this.form.getRawValue();
        const orNull = (s: string) => s.trim() || null;
        return {
            name: v.name.trim(),
            email: orNull(v.email),
            phone: orNull(v.phone),
            address: orNull(v.address),
            notes: orNull(v.notes),
            legalName: orNull(v.fiscal.legalName),
            taxId: orNull(v.fiscal.taxId),
            fiscalAddressLine: orNull(v.fiscal.address.line),
            fiscalPostalCode: orNull(v.fiscal.address.postalCode),
            fiscalCity: orNull(v.fiscal.address.city),
            fiscalProvince: orNull(v.fiscal.province)
        };
    }

    // Los mensajes de la API llegan por campo (nombre C#, "TaxId") o, en la regla del domicilio, por código y sin campo.
    private applyFieldErrors(fieldErrors: FieldError[] | undefined): void {
        for (const error of fieldErrors ?? []) {
            if (error.code === 'customer.fiscal_address_incomplete') {
                this.fiscalAddress.setErrors({ ...this.fiscalAddress.errors, api: error.message });
                this.fiscalAddress.markAsTouched();
                continue;
            }
            const control = this.controlFor(error.field);
            control?.setErrors({ ...control.errors, api: error.message });
            control?.markAsTouched();
        }
    }

    private controlFor(apiField: string): AbstractControl | null {
        const fiscal = this.form.controls.fiscal;
        const fiscalPaths: Record<string, AbstractControl> = {
            LegalName: fiscal.controls.legalName,
            TaxId: fiscal.controls.taxId,
            FiscalAddressLine: fiscal.controls.address.controls.line,
            FiscalPostalCode: fiscal.controls.address.controls.postalCode,
            FiscalCity: fiscal.controls.address.controls.city,
            FiscalProvince: fiscal.controls.province
        };
        return fiscalPaths[apiField] ?? this.form.get(apiField.charAt(0).toLowerCase() + apiField.slice(1));
    }
}
