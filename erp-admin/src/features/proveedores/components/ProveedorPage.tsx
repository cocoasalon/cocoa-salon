"use client";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import ModuleHeader from "@/components/ui/ModuleHeader";
import { useProveedores } from "@/features/proveedores/hooks/useProveedores";
import EmptyState from "@/components/ui/EmptyState";
import ErrorState from "@/components/ui/ErrorState";
import NoSearchResults from "@/components/ui/NoSearchResults";
import LoadingState from "@/components/ui/LoadingState";
import { Modal } from "@/components/ui/Modal";
import ModalSuccess from "@/components/ui/ModalSuccess";
import { useCreateProveedor } from "@/features/proveedores/hooks/useCreateProveedor";
import { useUpdateProveedor } from "@/features/proveedores/hooks/useUpdateProveedor";
import { Inbox, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { useDeleteProveedor } from "@/features/proveedores/hooks/useDeleteProveedor";
import type { Proveedor } from "@/features/proveedores/types/proveedor.types";

import { ProveedorForm } from "./ProveedorForm";



import Image from "next/image";

import ErrorIcon from "@/assets/images/adver.png";
import SearchEmptyIcon from "@/assets/images/lupa.png";

import { useEffect, useRef, useState } from "react";


import { SearchBar } from "@/components/ui/SearchBar";
import { Table } from "@/components/ui/Table";
import type {
  TableAction,
  TableColumn,
} from "@/components/ui/Table/Table.types";
import { Pagination } from "@/components/ui/Pagination";

export default function ProveedorPage() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [openModal, setOpenModal] = useState(false);
  const [openSuccess, setOpenSuccess] = useState(false);
  const [openEditModal, setOpenEditModal] = useState(false);
  const [selectedProvider, setSelectedProvider] =
    useState<Proveedor | null>(null);
  const [successMessage, setSuccessMessage] = useState("");
  const [openDeleteModal, setOpenDeleteModal] = useState(false);
  const savingProviderRef = useRef(false);
function formatPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");

  // Si viene como 50375943334, quitamos el 503
  const local = digits.startsWith("503")
    ? digits.slice(3)
    : digits;

  if (local.length !== 8) {
    return phone;
  }

  return `+503 ${local.slice(0, 4)}-${local.slice(4)}`;
}


  const handleEdit = (provider: Proveedor) => {
    setSelectedProvider(provider);
    setOpenEditModal(true);
  };

  const handleDelete = (provider: Proveedor) => {
    setSelectedProvider(provider);
    setOpenDeleteModal(true);
  };

  const openCreateProviderModal = () => setOpenModal(true);
  const closeCreateProviderModal = () => {
    if (!savingProviderRef.current) setOpenModal(false);
  };
  const closeEditProviderModal = () => {
    if (!savingProviderRef.current) setOpenEditModal(false);
  };

const {
  create,
  loading: creatingProvider,
} = useCreateProveedor();

const {
  update,
  loading: updatingProvider,
} = useUpdateProveedor();
const {
  remove,
  loading: deletingProvider,
} = useDeleteProveedor();
  


  const debounce = useDebouncedCallback();

  useEffect(() => {
    return debounce(() => {
    setDebouncedSearch(search);
    setCurrentPage(1);
  }, 500);
  }, [search, debounce]);

  const isSearching = search !== debouncedSearch;

  const columns: TableColumn<Proveedor>[] = [
    {
      key: "provider",
      header: "Proveedor",
      accessor: (provider) => provider.provider,
    },
    {
      key: "phone",
      header: "Teléfono",
      accessor: (provider) => formatPhone(provider.phone),
    },
  ];

  const actions: TableAction<Proveedor>[] = [
    {
      icon: Pencil,
      label: "Editar proveedor",
      onClick: handleEdit,
      className: "text-black transition-colors hover:text-brand-primary",
    },
    {
      icon: Trash2,
      label: "Eliminar proveedor",
      onClick: handleDelete,
      className: "text-[#FF3B30] hover:text-red-700",
    },
  ];

  

  const {
  providers,
  pagination,
  loading,
  error,
  isEmpty,
  isNoResults,
  refresh,
} = useProveedores(debouncedSearch, currentPage, 10);

  return (
    <main>
      <ModuleHeader title="Proveedores" description="Gestiona y visualiza la información de tus proveedores." />

      <div
  className={`
    mt-6
    bg-white
    p-5
    rounded-lg
    border
    border-gray-400
  `}
>
       <div className="mb-5 flex items-center gap-4">
  <button
  onClick={openCreateProviderModal}
  className="
      h-[42px]
      rounded-md
      bg-brand-primary
      px-6
      text-sm
      font-medium
      text-brand-text-claro
      transition-colors
      hover:bg-brand-primary-hover
  "
>
  Agregar proveedor
</button>

  <SearchBar
    value={search}
    onChange={setSearch}
  />

  
</div>
{isSearching || loading ? (
  <LoadingState />
) : error ? (
  <ErrorState
    image={
      <Image
        src={ErrorIcon}
        alt="Error"
        width={120}
        height={120}
      />
    }
    title="No se pudieron cargar los proveedores"
    description="Ocurrió un error al intentar cargar la información. Por favor, intenta nuevamente."
    buttonText="Reintentar"
    onRetry={() => {
      void refresh();
    }}
  />
) : isEmpty ? (
  <EmptyState
    image={
      <Inbox size={96} strokeWidth={1.5} className="text-brand-primary" aria-hidden="true" />
    }
    title="No hay proveedores aún"
    description="Cuando agregues algún proveedor, aparecerá aquí."
    helperText="Puedes agregar tu primer proveedor para comenzar."
    buttonText="Agregar proveedor"
    onButtonClick={openCreateProviderModal}
  />
) : isNoResults ? (
  <NoSearchResults
    image={
      <Image
        src={SearchEmptyIcon}
        alt="Sin resultados"
        width={320}
        height={320}
      />
    }
    title="No encontramos resultados"
    description="No encontramos resultados para la búsqueda realizada."
    buttonText="Limpiar búsqueda"
    onButtonClick={() => {
      setSearch("");
      setCurrentPage(1);
    }}
  />
) : (
  <>
    <Table<Proveedor>
      columns={columns}
      data={providers}
      rowKey={(provider) => provider.id}
      actions={actions}
    />

    <div className="mt-6">
      <Pagination
        currentPage={currentPage}
        totalPages={pagination.totalPages}
        onPageChange={setCurrentPage}
      />
    </div>
  </>
)}
      </div>
<Modal
  isOpen={openModal}
  title="Agregar proveedor"
  onClose={closeCreateProviderModal}
  size="xl"
  headerDivider={false}
>
  

 <ProveedorForm
    loading={creatingProvider}
    onCancel={closeCreateProviderModal}
    onSubmit={async (data) => {
      if (savingProviderRef.current) return;
      savingProviderRef.current = true;
      try {
        const response = await create(data);
        if (response.status !== 201) throw new Error("No se pudo guardar el proveedor.");
        await refresh();
        setSuccessMessage("¡Proveedor agregado con éxito!");
        setOpenModal(false);
        setOpenSuccess(true);
      } finally {
        savingProviderRef.current = false;
      }
    }}
  />
</Modal>

<ModalSuccess
  isOpen={openSuccess}
  message={successMessage}
  onAccept={() => setOpenSuccess(false)}
/>

<Modal
  isOpen={openEditModal}
  title="Editar proveedor"
  onClose={closeEditProviderModal}
>
  {selectedProvider && <ProveedorForm
    provider={selectedProvider}
    loading={updatingProvider}
    onCancel={closeEditProviderModal}
    onSubmit={async (data) => {
      if (savingProviderRef.current) return;
      savingProviderRef.current = true;
      try {
        const response = await update(selectedProvider.id, data, {
          companyName: selectedProvider.provider,
          contactName: selectedProvider.contactName,
        });
        if (response.status !== 200) throw new Error("No se pudo actualizar el proveedor.");
        await refresh();
        setSuccessMessage("¡Información actualizada correctamente!");
        setOpenEditModal(false);
        setOpenSuccess(true);
      } finally {
        savingProviderRef.current = false;
      }
    }}
  />}
</Modal>
<Modal
  isOpen={openDeleteModal}
  title="Confirmar eliminación"
  onClose={() => setOpenDeleteModal(false)}
  size="md"
  headerDivider={false}
  closeButtonClassName="rounded-full p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
>
  <div className="flex flex-col items-center px-2 pb-2 pt-1 text-center">

  <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-red-50 ring-8 ring-red-50/50">
    <TriangleAlert size={32} strokeWidth={1.8} className="text-red-600" aria-hidden="true" />
  </div>

  <h3 className="mb-2 text-xl font-semibold text-brand-text-oscuro">
    Eliminar proveedor
  </h3>

  <p className="mb-6 max-w-[320px] text-sm leading-relaxed text-slate-500">
    ¿Estás seguro de que deseas eliminar este proveedor?
  </p>

  <div className="grid w-full grid-cols-2 gap-3">

    <button
      type="button"
      onClick={() => setOpenDeleteModal(false)}
      className="min-h-11 rounded-lg border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-600 transition-all duration-200 hover:-translate-y-0.5 hover:bg-red-50 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 motion-reduce:transform-none motion-reduce:transition-none"
    >
      Cancelar
    </button>

    <button
  type="button"
  disabled={deletingProvider}
  onClick={async () => {
    if (!selectedProvider) return;

    const response = await remove(selectedProvider.id);

    if (response.status === 204) {
      await refresh();

      setOpenDeleteModal(false);

      setSuccessMessage("¡Proveedor eliminado correctamente!");

      setOpenSuccess(true);
    }
  }}
  className="min-h-11 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-red-700 enabled:hover:shadow-md enabled:active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transform-none motion-reduce:transition-none"
>
  {deletingProvider ? "Eliminando..." : "Eliminar"}
</button>

  </div>

</div>
</Modal>
    </main>
  );
}
