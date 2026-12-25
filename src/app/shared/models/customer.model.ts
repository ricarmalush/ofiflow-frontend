// Espejo TS de CustomerDto y de los comandos de clientes (OfiFlow.Application.Customers).

export type CustomerType = 'Person' | 'Company';

export const CUSTOMER_TYPE_LABELS: Readonly<Record<CustomerType, string>> = {
    Person: 'Particular',
    Company: 'Empresa'
};

// Límites de OfiFlow.Domain.Customers (Customer y PhoneNumber). El formulario los usa para avisar
// antes de enviar; la API los vuelve a validar y es la que manda.
export const CUSTOMER_LIMITS = {
    nameMaxLength: 200,
    addressMaxLength: 500,
    notesMaxLength: 2000,
    phonePattern: /^\+?[0-9\s\-()]{6,20}$/,
    // Datos fiscales (spec 027). Los mismos números que el dominio: Customer y SpanishTaxId.
    legalNameMaxLength: 200,
    fiscalAddressLineMaxLength: 200,
    fiscalCityMaxLength: 100,
    fiscalProvinceMaxLength: 100,
    taxIdInputMaxLength: 20
} as const;

// Bloque fiscal del cliente (spec 027). La API lo manda solo a quien tiene Customers.ReadFiscal;
// a los demás la clave no aparece en la respuesta.
export interface CustomerFiscal {
    legalName: string | null;
    taxId: string | null;
    fiscalAddressLine: string | null;
    fiscalPostalCode: string | null;
    fiscalCity: string | null;
    fiscalProvince: string | null;
}

export interface Customer {
    id: string;
    type: CustomerType;
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    notes: string | null;
    fiscal?: CustomerFiscal;
}

// Lo que se edita. El tipo solo se elige al crear: UpdateCustomer no lo cambia.
// El PUT sustituye el bloque fiscal entero (R6): un campo fiscal que no se manda BORRA el que había.
export interface CustomerInput extends CustomerFiscal {
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    notes: string | null;
}
