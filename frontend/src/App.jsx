import { Navigate, Route, Routes } from "react-router-dom";
import { Articles, ArticlePage, ArticleEditor } from "./pages/Articles.jsx";
import Layout from "./components/Layout";
import DashboardLayout from "./components/DashboardLayout.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";
import AdminResourceList from "./pages/AdminResourceList.jsx"
import BulkImport from "./pages/BulkImport.jsx";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ResourceDetail from "./pages/ResourceDetail";
import ResourceList from "./pages/ResourceList";
import ResourceForm from "./pages/ResourceForm";
import ResourceRead from "./pages/ResourceRead";
import ChangePassword from "./pages/ChangePassword.jsx";
import Activity from "./pages/Activity.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Account from "./pages/Account.jsx";
import Grants from "./pages/Grants.jsx";
import Users from "./pages/Users.jsx";
import Categories from "./pages/Categories.jsx";
import Tags from "./pages/Tags.jsx";
import Reports from "./pages/Reports.jsx";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ResourceList />} />
        <Route path="articles" element={<Articles />} />
        <Route path="articles/:id" element={<ArticlePage />} />
        <Route element={<ProtectedRoute roles={["admin"]} />}>
          <Route path="articles/new" element={<ArticleEditor />} />
          <Route path="articles/:id/edit" element={<ArticleEditor />} />
        </Route>
        {/* F1: منو فقط تجربه کاربری است. محافظت این مسیر به تسک بعدی موکول شد. */}
        <Route path="resources/new" element={<ResourceForm />} />
        <Route path="resources/:id/edit" element={<ResourceForm />} />
        <Route path="resources/:id/read" element={<ResourceRead />} />
        <Route path="resources/:id/preview" element={<ResourceRead preview />} />
        <Route path="resources/:id" element={<ResourceDetail />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />

        <Route element={<ProtectedRoute />}>
          <Route path="change-password" element={<ChangePassword />} />
          <Route path="dashboard/account" element={<Account />} />
          <Route path="dashboard" element={<DashboardLayout />}>
            <Route index element={<Dashboard />} />
            <Route element={<ProtectedRoute roles={["admin"]} />}>
              <Route path="users" element={<Users />} />
              <Route path="grants" element={<Grants />} />
              <Route path="activity" element={<Activity />} />
              <Route path="categories" element={<Categories />} />
              <Route path="tags" element={<Tags />} />
              <Route path="reports" element={<Reports />} />
            </Route>
          </Route>
        </Route>

        <Route element={<ProtectedRoute roles={['librarian', 'admin']} />}>
          <Route path="panel" element={<Navigate to="/panel/resources" replace />} />
          <Route path="panel/resources" element={<AdminResourceList />} />
          <Route path="panel/bulk" element={<BulkImport />} />
        </Route>
      </Route>
    </Routes>
  );
}
