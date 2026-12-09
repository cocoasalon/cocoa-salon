import {
  LayoutDashboard,
  Truck,
  ShoppingCart,
  Package,
  Boxes,
  Users,
  Store,
  BarChart3,
  Handshake,
  List,
} from "lucide-react";

import type { SidebarItemType } from "./Sidebar.types";

export const sidebarItems: SidebarItemType[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
    permission: "dashboard:read",
  },
  {
    id: "proveedores",
    label: "Proveedores",
    href: "/Provedor",
    icon: Truck,
    permission: "suppliers:read",
  },
  {
    id: "compras",
    label: "Compras",
    href: "/compras",
    icon: ShoppingCart,
    permission: "purchases:read",
  },
  {
    id: "productos",
    label: "Productos",
    href: "/productos",
    icon: Package,
    permission: "products:read",
  },
  {
    id: "inventario",
    label: "Inventario",
    href: "/inventario",
    icon: Boxes,
    permission: "inventory:read",
  },
  {
    id: "clientes",
    label: "Clientes",
    href: "/clientes",
    icon: Users,
    permission: "customers:read",
  },
  {
    id: "punto-venta",
    label: "Punto de venta",
    href: "/punto-venta",
    icon: Store,
    permission: "pos:access",
  },
  {
    id: "ventas",
    label: "Ventas",
    href: "/ventas",
    icon: BarChart3,
    permission: "orders:read",
  },
  {
    id: "equipo",
    label: "Equipo",
    href: "/equipo",
    icon: Handshake,
    permission: "users:read",
  },
  {
    id: "contenido",
    label: "Gestión de contenido",
    href: "/contenido",
    icon: List,
    permission: "CONTENT_READ",
  },
];
